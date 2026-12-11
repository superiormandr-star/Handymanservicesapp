import {resolveDotServicePurchaser} from './dot-service-purchaser.mjs';
// Standalone adapter. No provider calls, entitlement writes, routes, or secrets.
// Public callers must not supply the provider arguments or choose a local subject ID.
const packages = Object.freeze({
 'customer-membership': { role:'customer', header:'x-customer-account' },
 'contractor-contractor1': { role:'contractor', header:'x-contractor-key', rank:1 },
 'contractor-contractor2': { role:'contractor', header:'x-contractor-key', rank:2 },
 'contractor-contractor3': { role:'contractor', header:'x-contractor-key', rank:3 },
 'bids-monitor': { role:'bids', header:'x-service-purchaser-key', service:true },
 'bids-managed': { role:'bids', header:'x-service-purchaser-key', service:true },
 'bids-executive': { role:'bids', header:'x-service-purchaser-key', service:true },
 'business-management-premium': { role:'business-management', header:'x-service-purchaser-key', service:true },
});
const packageFor = key => typeof key === 'string' && Object.hasOwn(packages,key) ? packages[key] : null;
const token=/^[a-f0-9]{64}$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const subscriptionPattern=/^I-[A-Z0-9]{3,60}$/;
const planPattern=/^P-[A-Z0-9]{3,60}$/;
const nowValid = value => Number.isSafeInteger(value) && value>0;
const first=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const run=(db,sql,...args)=>db.prepare(sql).bind(...args).run();
const digest=async key=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key))),b=>b.toString(16).padStart(2,'0')).join('');
const enrollmentColumns='id,membership_id,subject_role,subject_id,package_key,created_at';
const safeEnrollment=r=>r&&({id:r.id,membershipId:r.membership_id,subjectRole:r.subject_role,subjectId:r.subject_id,packageKey:r.package_key,createdAt:r.created_at});
const reply=(code,status)=>({code,status});
const eligibleLicense="review_state='approved' AND license_until>? AND json_valid(license_scopes)=1 AND CASE WHEN json_valid(license_scopes)=1 THEN json_type(license_scopes)='array' AND json_array_length(license_scopes)>0 ELSE 0 END";
const rankSql="CASE prior.package_key WHEN 'contractor-contractor1' THEN 1 WHEN 'contractor-contractor2' THEN 2 WHEN 'contractor-contractor3' THEN 3 ELSE 0 END";
const higherBound = id => `EXISTS (SELECT 1 FROM spc2_subject_billing_enrollments prior
 JOIN spc2_subject_billing_subscriptions owned ON prior.id=owned.enrollment_id
 WHERE prior.subject_role='contractor' AND prior.subject_id=${id} AND (${rankSql})>?)`;

export async function enrollBillingSubject({request,env,packageKey,now=Date.now()}={}){
 const policy=packageFor(packageKey);
 if(!policy||policy.service&&env?.SPC2_SERVICE_SUBJECT_BILLING!=='1')return reply('enrollment_authority_unavailable',409);
 if(request?.method!=='POST'||request.headers.get('origin')!==new URL(request.url).origin)return reply('same_origin_post_required',403);
 const key=request.headers.get(policy.header)||'';
 if(!token.test(key))return reply('subject_authentication_required',401);
 const db=env?.DB;
 if(!db||!nowValid(now))return reply('enrollment_unavailable',503);
 const hash=await digest(key);
 if(policy.service){
  const identity=await resolveDotServicePurchaser({request,env,packageKey});
  if(!identity||identity.subjectRole!==policy.role)return reply('subject_not_eligible',403);
  await run(db,`INSERT INTO spc2_subject_billing_enrollments (${enrollmentColumns})
   SELECT ?,?,a.role,a.id,a.package_key,? FROM dot_service_purchasers a
   WHERE a.id=? AND a.key_hash=? AND a.role=? AND a.package_key=? AND a.state='approved'
   ON CONFLICT(subject_role,subject_id,package_key) DO NOTHING`,
   crypto.randomUUID(),crypto.randomUUID(),now,identity.subjectId,hash,policy.role,packageKey);
  const row=await first(db,`SELECT e.* FROM spc2_subject_billing_enrollments e JOIN dot_service_purchasers a ON a.id=e.subject_id
   WHERE e.subject_role=? AND e.subject_id=? AND e.package_key=?
   AND a.role=e.subject_role AND a.package_key=e.package_key AND a.key_hash=? AND a.state='approved'`,
   policy.role,identity.subjectId,packageKey,hash);
  return row?{...reply('enrolled',200),enrollment:safeEnrollment(row)}:reply('subject_not_eligible',403);
 }
 // Job-only and generic application keys do not authenticate these account roles.
 const identity=policy.role==='customer'
   ? await first(db,'SELECT id FROM spc2_customer_accounts WHERE key_hash=?',hash)
   : await first(db,'SELECT id FROM dot_contractor_profiles WHERE key_hash=?',hash);
 if(!identity)return reply('subject_authentication_required',401);

 // Repeat start requests return the same enrollment. No paid state is written here.
 // Under the legacy rule new lower-tier enrollment is denied; open Site B keeps each purchased tier independent.
 const id=crypto.randomUUID(), membership=crypto.randomUUID(), seconds=Math.floor(now/1000);
 const open=env.DOT_SITE_B_OPEN_ENROLLMENT==='1';
 const gate=open?"review_state<>'rejected'":eligibleLicense;
 const gateArgs=open?[]:[seconds];
 const stmt=policy.role==='customer'
 ? ["SELECT ?,?, 'customer',a.id,?,? FROM spc2_customer_accounts a WHERE a.id=? AND a.key_hash=?",id,membership,packageKey,now,identity.id,hash]
 : [`SELECT ?,?, 'contractor',a.id,?,? FROM dot_contractor_profiles a
   WHERE a.id=? AND a.key_hash=? AND ${gate}
   ${open?'':'AND NOT '+higherBound('a.id')}`,
   id,membership,packageKey,now,identity.id,hash,...gateArgs,...(open?[]:[policy.rank])];
 const [query,...args]=stmt;
 await run(db,`INSERT INTO spc2_subject_billing_enrollments (${enrollmentColumns}) ${query}
 ON CONFLICT(subject_role,subject_id,package_key) DO NOTHING`,...args);
 const table=policy.role==='customer'?'spc2_customer_accounts':'dot_contractor_profiles';
 const assurance=policy.role==='customer'?'':` AND (${gate})`;
 const authParams=policy.role==='customer'?[hash]:[hash,...gateArgs];
 const noNewLower=policy.role==='customer'||open?'':` AND (EXISTS (
   SELECT 1 FROM spc2_subject_billing_subscriptions s WHERE s.enrollment_id=e.id
 ) OR NOT ${higherBound('e.subject_id')})`;
 const rankParams=policy.role==='customer'||open?[]:[policy.rank];
 const row=await first(db,`SELECT e.* FROM spc2_subject_billing_enrollments e
 WHERE e.subject_role=? AND e.subject_id=? AND e.package_key=? AND EXISTS(
 SELECT 1 FROM ${table} WHERE id=e.subject_id AND key_hash=?${assurance})${noNewLower}`,policy.role,identity.id,packageKey,...authParams,...rankParams);
 if(!row)return reply('subject_not_eligible',403);
 return {...reply('enrolled',200),enrollment:safeEnrollment(row)};
}

export async function bindCreatedSubjectSubscription({
 db,enrollment,providerSubscription,expectedPlanId,open=false,now=Date.now(),
}={}){
 // Call only after authenticated, idempotent provider creation with the server-owned
 // enrollment ID as custom_id. Never pass browser/webhook data into this function.
 if(!db||!uuid.test(enrollment?.id||'')||!uuid.test(enrollment?.membershipId||'')||
    !uuid.test(enrollment?.subjectId||'')||!nowValid(now)||
    !planPattern.test(expectedPlanId||'')||!subscriptionPattern.test(providerSubscription?.id||'')||
    providerSubscription.custom_id!==enrollment.id||providerSubscription.plan_id!==expectedPlanId||
    packageFor(enrollment.packageKey)?.role!==enrollment.subjectRole)return null;
 const policy=packageFor(enrollment.packageKey), seconds=Math.floor(now/1000);
 // The provider returned the globally unique ID. Bind it only while the enrolled
 // local subject is still eligible at the time of binding.
 const table=policy.service?'dot_service_purchasers':policy.role==='customer'?'spc2_customer_accounts':'dot_contractor_profiles';
 const assurance=policy.service?" AND state='approved' AND role=e.subject_role AND package_key=e.package_key":policy.role==='contractor'?` AND (${open?"review_state<>'rejected'":eligibleLicense})`:'';
 const authParams=policy.role==='contractor'&&!open?[seconds]:[];
 const noLower=policy.role==='contractor'&&!open?` AND NOT ${higherBound('e.subject_id')}`:'';
 const rankParams=policy.role==='contractor'&&!open?[policy.rank]:[];
 await run(db,`INSERT INTO spc2_subject_billing_subscriptions (subscription_id,enrollment_id,plan_id,created_at)
 SELECT ?,e.id,?,? FROM spc2_subject_billing_enrollments e
 WHERE e.id=? AND e.membership_id=? AND e.subject_role=? AND e.subject_id=? AND e.package_key=?
 AND EXISTS (SELECT 1 FROM ${table} WHERE id=e.subject_id${assurance})${noLower}
 ON CONFLICT DO NOTHING`,providerSubscription.id,expectedPlanId,now,enrollment.id,enrollment.membershipId,
 enrollment.subjectRole,enrollment.subjectId,enrollment.packageKey,...authParams,...rankParams);
 return lookupSubjectSubscription({db,subscriptionId:providerSubscription.id,customId:enrollment.id,
   packageKey:enrollment.packageKey,planId:expectedPlanId});
}

export async function lookupSubjectSubscription({db,subscriptionId,customId,packageKey,planId}={}){
 // This is a read, not a proof of event authenticity or payment. The caller must
 // first check the signed event, authoritative provider subscription and live terms.
 const policy=packageFor(packageKey);
 if(!db||!policy||!uuid.test(customId||'')||!subscriptionPattern.test(subscriptionId||'')||
    !planPattern.test(planId||''))return null;
 const result=await first(db,`SELECT e.*,s.subscription_id,s.plan_id
 FROM spc2_subject_billing_subscriptions s JOIN spc2_subject_billing_enrollments e ON e.id=s.enrollment_id
 WHERE s.subscription_id=? AND e.id=? AND e.package_key=? AND e.subject_role=? AND s.plan_id=?
 AND NOT EXISTS(SELECT 1 FROM spc2_applications WHERE paypal_subscription_id=s.subscription_id OR id=e.id)`,
 subscriptionId,customId,packageKey,policy.role,planId);
 return result?{...safeEnrollment(result),subscriptionId:result.subscription_id,planId:result.plan_id}:null;
}

// Account ownership survives loss of eligibility for new purchases. An expired
// contractor license must not keep the owner from cancelling recurring billing.
export async function lookupOwnedSubjectBillingForCancellation({request,env,packageKey}={}){
 const policy=packageFor(packageKey);
 if(!policy||policy.service&&env?.SPC2_SERVICE_SUBJECT_BILLING!=='1'||!env?.DB||request?.method!=='POST'||request.headers.get('origin')!==new URL(request.url).origin)return null;
 const key=request.headers.get(policy.header)||'';
 if(!token.test(key))return null;
 const table=policy.service?'dot_service_purchasers':policy.role==='customer'?'spc2_customer_accounts':'dot_contractor_profiles';
 const r=await first(env.DB,`SELECT e.*,s.subscription_id,s.plan_id
  FROM spc2_subject_billing_subscriptions s JOIN spc2_subject_billing_enrollments e ON e.id=s.enrollment_id
  JOIN ${table} a ON a.id=e.subject_id
  WHERE e.package_key=? AND e.subject_role=? AND a.key_hash=?`,packageKey,policy.role,await digest(key));
 if(!r)return null;
 return lookupSubjectSubscription({db:env.DB,subscriptionId:r.subscription_id,customId:r.id,packageKey,planId:r.plan_id});
}

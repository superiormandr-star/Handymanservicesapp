// The trusted transport must fetch the exact provider record after user confirmation.
// This module deliberately has no checkout or event routes or provider client.
const cust="customer-membership";
const contractors=new Set(["contractor-contractor1","contractor-contractor2","contractor-contractor3"]);
const keyRe=/^[a-f0-9]{64}$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const subRe=/^I-[A-Z0-9]{3,60}$/;
const planRe=/^P-[A-Z0-9]{3,60}$/;
const statusMap=Object.freeze({CANCELLED:"canceled",EXPIRED:"expired"});
const ms=n=>Number.isSafeInteger(n)&&n>=1000000000000&&n<=253402300799999;
const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),n=>n.toString(16).padStart(2,"0")).join("");
const bind=(db,q,...args)=>db.prepare(q).bind(...args);
const unambiguous=(alias)=>`NOT EXISTS(SELECT 1 FROM spc2_applications a WHERE a.paypal_subscription_id=${alias}.subscription_id OR a.id=${alias}.custom_id)
 AND (SELECT COUNT(*) FROM spc2_subject_subscription_generations allgen WHERE allgen.subscription_id=${alias}.subscription_id)=1`;
const eligible="a.review_state='approved' AND a.license_until>? AND CASE WHEN json_valid(a.license_scopes) THEN json_type(a.license_scopes)='array' AND json_array_length(a.license_scopes)>0 ELSE 0 END";
const exactMembership=`m.id=g.membership_id AND m.subject_role=g.subject_role AND m.subject_id=g.subject_id AND m.package_key=g.package_key`;
const earlierSnapshot=`m.status IN ('canceled','expired') AND m.verified_at>? AND m.verified_at<=?
 AND (m.paid_through_at IS NULL OR (m.paid_through_at>=1000000000 AND m.paid_through_at<=?))`;
// Ignore unrelated/manual entitlements, never an unelapsed verified period even
// when an EXPIRED status has cleared the display-window field.
const noUnelapsedEntitlement=`NOT EXISTS (
 SELECT 1 FROM dot_customer_entitlements de WHERE g.subject_role='customer'
 AND de.customer_id=g.subject_id AND de.period_end>?
 AND substr(de.id,1,length('spc2-paid:'||g.membership_id||':'))='spc2-paid:'||g.membership_id||':'
) AND NOT EXISTS (
 SELECT 1 FROM dot_member_site_b_cycles link JOIN dot_contractor_entitlements ce ON ce.id=link.entitlement_id
 WHERE g.subject_role='contractor' AND link.membership_id=g.membership_id AND ce.contractor_id=g.subject_id
 AND ce.tier=g.package_key AND ce.period_end>?
)`;
const claimOf=r=>r&&({id:r.id,membershipId:r.membership_id,subjectRole:r.subject_role,subjectId:r.subject_id,packageKey:r.package_key,planId:r.plan_id,previousSubscriptionId:r.previous_subscription_id});
const generationOf=r=>r&&({id:r.custom_id,membershipId:r.membership_id,subjectRole:r.subject_role,subjectId:r.subject_id,packageKey:r.package_key,planId:r.plan_id,subscriptionId:r.subscription_id,previousSubscriptionId:r.predecessor});

export async function claimSubjectResubscription({request,env,packageKey,previous,now=Date.now()}={}){
 const role=packageKey===cust?"customer":contractors.has(packageKey)?"contractor":null;
 if(!role||!env?.DB||!ms(now)||request?.method!=="POST"||request.headers.get("origin")!==new URL(request.url).origin)return null;
 const key=request.headers.get(role==="customer"?"x-customer-account":"x-contractor-key")||"";
 if(!keyRe.test(key)||!subRe.test(previous?.subscriptionId||"")||!uuid.test(previous?.customId||"")||
    !planRe.test(previous?.planId||"")||!Object.hasOwn(statusMap,previous?.status)||!ms(previous?.fetchedAt)||
    previous.fetchedAt>now||previous.fetchedAt<now-120000)return null;
 const t=Math.floor(now/1000), storage=env.DB;
 const table=role==="customer"?"spc2_customer_accounts":"dot_contractor_profiles";
 const open=env.DOT_SITE_B_OPEN_ENROLLMENT==='1';
 const licensing=role==="contractor"?" AND "+(open?"a.review_state<>'rejected'":eligible):"";
 const extra=role==="contractor"&&!open?[t]:[];
 const oldRoleCond=`g.subscription_id=? AND g.custom_id=? AND g.plan_id=? AND g.subject_role=? AND g.package_key=?
 AND a.key_hash=?${licensing} AND ${unambiguous("g")}
 AND m.status=? AND ${earlierSnapshot} AND ${noUnelapsedEntitlement} AND ec.reversal_hold=0`;
 const args=[previous.subscriptionId,previous.customId,previous.planId,role,packageKey,await hash(key),
 ...extra,statusMap[previous.status],999999999,t,t,t,t];
 const from=`FROM spc2_subject_subscription_generations g JOIN ${table} a ON a.id=g.subject_id
 JOIN dot_member_subscriptions m ON ${exactMembership} JOIN spc2_billing_event_cursors ec ON ec.subscription_id=g.subscription_id`;
 const id=crypto.randomUUID(), mid=crypto.randomUUID();
 await bind(storage,`INSERT INTO spc2_subject_renewal_claims
 (id,previous_subscription_id,previous_membership_id,membership_id,subject_role,subject_id,package_key,plan_id,created_at)
 SELECT ?,g.subscription_id,g.membership_id,?,g.subject_role,g.subject_id,g.package_key,g.plan_id,? ${from}
 WHERE ${oldRoleCond}
 ON CONFLICT(previous_subscription_id) DO NOTHING`,id,mid,now,...args).run();
 // Same claim may be retried after re-verification. Once bound, a returned claim
 // is status-only; never generate another provider request for that claim.
 const row=await bind(storage,`SELECT c.*,l.subscription_id AS replacement_subscription_id ${from}
 JOIN spc2_subject_renewal_claims c ON c.previous_subscription_id=g.subscription_id
 LEFT JOIN spc2_subject_renewal_links l ON l.claim_id=c.id WHERE ${oldRoleCond}`,...args).first();
 return row?{...claimOf(row),replacementSubscriptionId:row.replacement_subscription_id??null,providerVerifiedAt:previous.fetchedAt}:null;
}

// Reserve exactly one outbound attempt only after a fresh successful claim check.
 // If the provider response is lost, retain this reservation; automatic retries
 // after provider idempotency expires would risk duplicate charges.
export async function reserveSubjectResubscriptionDispatch({db,claim,open=false,now=Date.now()}={}){
 if(!db||claim?.replacementSubscriptionId||!uuid.test(claim?.id||"")||!ms(now)||
    !ms(claim.providerVerifiedAt)||claim.providerVerifiedAt>now||claim.providerVerifiedAt<now-120000)return false;
 const t=Math.floor(now/1000), table=claim.subjectRole==="customer"?"spc2_customer_accounts":"dot_contractor_profiles";
 const extra=claim.subjectRole==="contractor"&&!open?[t]:[];
 const licensing=claim.subjectRole==="contractor"?" AND "+(open?"a.review_state<>'rejected'":eligible):"";
 const result=await bind(db,`INSERT INTO spc2_subject_renewal_dispatches(claim_id,reserved_at)
 SELECT c.id,? FROM spc2_subject_renewal_claims c
 JOIN spc2_subject_subscription_generations g ON g.subscription_id=c.previous_subscription_id
 JOIN ${table} a ON a.id=c.subject_id
 JOIN dot_member_subscriptions m ON ${exactMembership}
 JOIN spc2_billing_event_cursors ec ON ec.subscription_id=g.subscription_id
 WHERE c.id=? AND c.membership_id=? AND c.subject_role=? AND c.subject_id=? AND c.package_key=?
 AND c.plan_id=? AND c.previous_subscription_id=? AND c.previous_membership_id=g.membership_id
 AND ${unambiguous("g")} AND ec.reversal_hold=0 AND ${earlierSnapshot} AND ${noUnelapsedEntitlement}${licensing}
 AND NOT EXISTS(SELECT 1 FROM spc2_subject_renewal_links owned WHERE owned.claim_id=c.id)
 ON CONFLICT(claim_id) DO NOTHING`,now,claim.id,claim.membershipId,claim.subjectRole,claim.subjectId,
 claim.packageKey,claim.planId,claim.previousSubscriptionId,999999999,t,t,t,t,...extra).run();
 return result.meta?.changes===1;
}

export async function bindSubjectResubscription({db,claim,created,open=false,now=Date.now()}={}){
 // 'created' comes only from the provider create response tied to this claim id
 // and server-side plan. Never use a callback body or browser-selected claim.
 if(!db||!uuid.test(claim?.id||"")||!uuid.test(claim?.membershipId||"")||!uuid.test(claim?.subjectId||"")||
    !subRe.test(created?.id||"")||!subRe.test(claim?.previousSubscriptionId||"")||
    created.id===claim.previousSubscriptionId||created.custom_id!==claim.id||!planRe.test(claim?.planId||"")||
    created.plan_id!==claim.planId||!ms(now))return null;
 const t=Math.floor(now/1000), table=claim.subjectRole==="customer"?"spc2_customer_accounts":"dot_contractor_profiles";
 const extra=claim.subjectRole==="contractor"&&!open?[t]:[];
 const licensing=claim.subjectRole==="contractor"?" AND "+(open?"a.review_state<>'rejected'":eligible):"";
 await bind(db,`INSERT INTO spc2_subject_renewal_links(subscription_id,claim_id,created_at)
 SELECT ?,c.id,? FROM spc2_subject_renewal_claims c
 JOIN spc2_subject_subscription_generations g ON g.subscription_id=c.previous_subscription_id
 JOIN ${table} a ON a.id=c.subject_id
 JOIN dot_member_subscriptions m ON ${exactMembership}
 JOIN spc2_billing_event_cursors ec ON ec.subscription_id=g.subscription_id
 WHERE c.id=? AND c.membership_id=? AND c.subject_role=? AND c.subject_id=? AND c.package_key=? AND c.plan_id=? AND c.previous_subscription_id=?
 AND c.previous_membership_id=g.membership_id AND ${unambiguous("g")}
 AND ec.reversal_hold=0 AND ${earlierSnapshot} AND ${noUnelapsedEntitlement}${licensing}
 AND EXISTS (SELECT 1 FROM spc2_subject_renewal_dispatches d WHERE d.claim_id=c.id)
 ON CONFLICT DO NOTHING`,created.id,now,claim.id,claim.membershipId,claim.subjectRole,claim.subjectId,
 claim.packageKey,claim.planId,claim.previousSubscriptionId,999999999,t,t,t,t,...extra).run();
 return lookupSubjectGeneration({db,subscriptionId:created.id,customId:claim.id,packageKey:claim.packageKey,planId:claim.planId});
}

// Transactions use this predicate directly in cursor/projection writes, not just
// a prior JS lookup. The placeholder arguments are sub id, custom id, package, plan.
// Keep signed historical reversal auditing separate, with no entitlement mutations.
export const currentSubjectGenerationPredicate=`EXISTS(
 SELECT 1 FROM spc2_subject_subscription_generations g
 WHERE g.subscription_id=? AND g.custom_id=? AND g.package_key=? AND g.plan_id=? AND ${unambiguous("g")}
 AND NOT EXISTS(SELECT 1 FROM spc2_subject_renewal_claims newer WHERE newer.previous_subscription_id=g.subscription_id)
 AND (g.predecessor IS NULL OR EXISTS(SELECT 1 FROM spc2_billing_event_cursors pc
     WHERE pc.subscription_id=g.predecessor AND pc.reversal_hold=0))
)`;

export async function lookupSubjectGeneration({db,subscriptionId,customId,packageKey,planId}={}){
 if(!db||!subRe.test(subscriptionId||"")||!uuid.test(customId||"")||
   !planRe.test(planId||"")||(packageKey!==cust&&!contractors.has(packageKey)))return null;
 const args=[subscriptionId,customId,packageKey,planId];
 const r=await bind(db,`SELECT own.* FROM spc2_subject_subscription_generations own
 WHERE own.subscription_id=? AND own.custom_id=? AND own.package_key=? AND own.plan_id=?
 AND ${currentSubjectGenerationPredicate}`,...args,...args).first();
 return generationOf(r)??null;
}

// New debit/activation cannot be projected if the predecessor has a dispute.
// A refund on the *current* subscription must still revoke its own access.
export const exactSubjectGenerationPredicate=`EXISTS(
 SELECT 1 FROM spc2_subject_subscription_generations g WHERE g.subscription_id=? AND g.custom_id=?
 AND g.package_key=? AND g.plan_id=? AND ${unambiguous("g")}
)`;
export const latestSubjectGenerationPredicate=`EXISTS(
 SELECT 1 FROM spc2_subject_subscription_generations g WHERE g.subscription_id=? AND g.custom_id=?
 AND g.package_key=? AND g.plan_id=? AND ${unambiguous("g")}
 AND NOT EXISTS(SELECT 1 FROM spc2_subject_renewal_claims newer WHERE newer.previous_subscription_id=g.subscription_id)
)`;
export const historicalSubjectGenerationPredicate=`EXISTS(
 SELECT 1 FROM spc2_subject_subscription_generations g WHERE g.subscription_id=? AND g.custom_id=?
 AND g.package_key=? AND g.plan_id=? AND ${unambiguous("g")}
 AND EXISTS(SELECT 1 FROM spc2_subject_renewal_claims newer WHERE newer.previous_subscription_id=g.subscription_id)
)`;
export const supportsSubjectResubscription=packageKey=>packageKey===cust||contractors.has(packageKey);
export async function lookupExactSubjectGeneration({db,subscriptionId,customId,packageKey,planId}={}){
 if(!db||!subRe.test(subscriptionId||"")||!uuid.test(customId||"")||!planRe.test(planId||"")||!supportsSubjectResubscription(packageKey))return null;
 const params=[subscriptionId,customId,packageKey,planId];
 const row=await bind(db,`SELECT own.* FROM spc2_subject_subscription_generations own
 WHERE own.subscription_id=? AND own.custom_id=? AND own.package_key=? AND own.plan_id=?
 AND ${exactSubjectGenerationPredicate}`,...params,...params).first();
 return generationOf(row)??null;
}
export async function ownedLatestSubjectGeneration({request,env,packageKey}={}){
 if(!env?.DB||!supportsSubjectResubscription(packageKey)||request?.method!=="POST"||request.headers.get('origin')!==new URL(request.url).origin)return null;
 const role=packageKey===cust?'customer':'contractor',key=request.headers.get(role==='customer'?'x-customer-account':'x-contractor-key')||'';
 if(!keyRe.test(key))return null;
 const table=role==='customer'?'spc2_customer_accounts':'dot_contractor_profiles';
 const rows=await bind(env.DB,`SELECT g.* FROM spc2_subject_subscription_generations g JOIN ${table} a ON a.id=g.subject_id
 WHERE g.subject_role=? AND g.package_key=? AND a.key_hash=? AND ${unambiguous("g")}
 AND NOT EXISTS(SELECT 1 FROM spc2_subject_renewal_claims c JOIN spc2_subject_renewal_links l ON c.id=l.claim_id
 WHERE c.previous_subscription_id=g.subscription_id) LIMIT 2`,role,packageKey,await hash(key)).all();
 return rows?.results?.length===1?generationOf(rows.results[0]):null;
}

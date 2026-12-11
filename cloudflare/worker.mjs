import {dotSiteAApi,resumeSiteAJobs} from './dot-site-a-workflows.mjs';
import { SITE_A_TERMS,prepareVerifiedSiteACredits } from './dot-site-a-policy.mjs';
import {startSubjectResubscription} from './spc2-subject-renewal-transport.mjs';
import {supportsSubjectResubscription, ownedLatestSubjectGeneration, lookupExactSubjectGeneration,
 currentSubjectGenerationPredicate,latestSubjectGenerationPredicate,historicalSubjectGenerationPredicate} from './spc2-subject-renewal.mjs';
import {ownerDailyOperations} from './owner-daily-operations.mjs';
import {prepareSubjectEntitlementProjection} from './spc2-subject-entitlements.mjs';
import {enrollBillingSubject,bindCreatedSubjectSubscription,lookupSubjectSubscription,lookupOwnedSubjectBillingForCancellation} from './spc2-subject-billing.mjs';
import {dotServicePurchaserApi} from './dot-service-purchaser.mjs';
import {dotDivisionSelectionApi} from './dot-division-selection.mjs';
import {membershipLifecycle,verifiedProviderCycle} from './spc2-webhook-lifecycle.mjs';
import {prepareBillingProjection,prepareBillingEventCursor,prepareVerifiedSaleRecord} from './spc2-billing-projection.mjs';
import {DOT_POLICY_VERSION,dotPolicyAcceptance} from './dot-operational-policy.mjs';
import {recordDotDailyReport} from './dot-daily-operations.mjs';
import {dotEstimateFeedbackApi} from './dot-estimate-feedback.mjs';
import { dotJobScreeningApi, prepareScreeningIntake, screeningStatement, runScreening, resumePaidSiteBRoutineJobs } from './dot-job-screening.mjs';
import { dotMembershipCenterApi } from './dot-membership-center.mjs';
import { opportunityApi, sessionAuthorized } from './opportunity.mjs';
import { managerApi } from './manager-api.mjs';
import { restrictedContact } from './manager-leads.mjs';
import { authorizeDotCustomerPosting, dotCustomerApi, lookupDotCustomer, prepareDotCustomerJobLink } from './dot-customer.mjs';
import { dotContractorApi } from './dot-contractor.mjs';
import { dotPerProjectApi } from './dot-per-project.mjs';
import { dotBusinessManagementApi } from './dot-business-management.mjs';

const managerHeaders = {'cache-control':'private, no-store','x-content-type-options':'nosniff'};
async function managerBridge(request, env, url) {
 const json = (error,status) => Response.json({error},{status,headers:managerHeaders});
 if (!['GET','POST'].includes(request.method)) return json('Method not allowed.',405);
 if (request.method==='POST' && (request.headers.get('origin')!==url.origin ||
     !request.headers.get('content-type')?.startsWith('application/json'))) return json('Use the owner console to submit requests.',403);
 const gate = new Request(request.url,{headers:request.headers});
 if (!await sessionAuthorized(gate,env)) return json('Owner access required.',401);
 if (request.method==='GET' && request.headers.get('x-manager-session')==='check') {
  return new Response(null,{status:204,headers:managerHeaders});
 }
 if (!env.BUSINESS_MANAGER || !env.MANAGER_PROXY_SECRET) return json('Business Manager is awaiting its service binding.',503);
 let body;
 if (request.method==='POST') {
  const stream = request.body?.getReader();
  if (!stream) return json('Request body required.',400);
  const decoder = new TextDecoder();
  let size=0, content='';
  for (;;) {
   const {value,done}=await stream.read();
   if (done) break;
   size+=value.byteLength;
   if (size>16384) {
    await stream.cancel();
    return json('Manager request is too large.',413);
   }
   content+=decoder.decode(value,{stream:true});
  }
  try {
   const data=JSON.parse(content+decoder.decode());
   const fields=[data?.note,data?.prompt,data?.subject,data?.to,data?.label];
   if (fields.some(field=>typeof field==='string' && restrictedContact(field))) {
    return json('This contact is excluded from Manager follow-up.',403);
   }
   body=JSON.stringify(data);
  } catch {
   return json('Invalid Manager request.',400);
  }
 }
 return env.BUSINESS_MANAGER.fetch(new Request('https://manager.internal/assistant',{
  method:request.method,body,headers:{'content-type':'application/json','x-superior-app':'proconnect-two',
   'x-manager-proxy-secret':env.MANAGER_PROXY_SECRET}
 }));
}

const spc2Json=(data,status=200)=>Response.json(data,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
const spc2Hash=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))).map(b=>b.toString(16).padStart(2,'0')).join('');
const spc2Error=(message,status=400)=>spc2Json({error:message},status);
// Read only. Payment verification remains with the integration team; no browser can write this projection.
async function dotVerifiedCustomerMembership(env,{accountId,now}){
 const at=Math.floor(now.getTime()/1000);
 return !!await env.DB.prepare("SELECT 1 AS active FROM dot_customer_entitlements WHERE customer_id=? AND status='active' AND period_start<=? AND period_end>? LIMIT 1").bind(accountId,at,at).first();
}
async function spc2JobApi(request,env,url,ctx){
 const route=url.pathname;
 if(route==='/api/jobs'&&request.method==='POST'){
  if(Number(request.headers.get('content-length')||0)>1250000)return spc2Error('Job submission is too large',413);
  let data;try{data=await request.json()}catch{return spc2Error('Invalid JSON')}
  const str=(key,max)=>String(data[key]||'').trim().slice(0,max);
  if(data.website)return spc2Error('Submission rejected');
  const industry=str('industry',20),title=str('title',100),description=str('description',2200),city=str('city',100),category=str('category',70),name=str('name',100),email=str('email',180),phone=str('phone',40),address=str('address',180),bidLimit=Number(data.bidLimit);
  if(!['construction','automotive'].includes(industry)||title.length<5||description.length<20||city.length<2||name.length<2||(!email&&!phone)||!Number.isInteger(bidLimit)||bidLimit<1||bidLimit>3||data.consent!==true||data.rulesAccepted!==true)return spc2Error('Complete the required job details, contact information and agreements');
  if(env.DOT_MANAGER_DUTIES==='1'&&env.DOT_JOB_SCREENING!=='1')return spc2Error('Job screening is not available. Nothing was published.',503);
  if(env.DOT_MANAGER_DUTIES==='1'&&data.rulesVersion!==DOT_POLICY_VERSION)return spc2Error('Review and accept the current Rules & Regulations first.',422);
  if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return spc2Error('Invalid email');
  let customerGate, screening=false;
  if(env.DOT_JOB_SCREENING==='1'){
   try{customerGate=await prepareScreeningIntake({request,env,data,fields:{industry,title,description,category,city,name,email,phone,address}});}
   catch{return spc2Error('Job review is unavailable. Nothing was posted.',503)}
   if(customerGate.response)return customerGate.response;
   screening=true;
  }else if(env.DOT_CUSTOMER_WORKFLOWS==='1'){
   customerGate=await authorizeDotCustomerPosting({request,env,data,fields:{industry,title,description,category,city,name,email,phone,address},
    resolveMembership:context=>dotVerifiedCustomerMembership(env,context)});
   if(customerGate.response)return customerGate.response;
  }
  const attachments=Array.isArray(data.attachments)?data.attachments:[];
  if(attachments.length>3)return spc2Error('Maximum three attachments');
  if(screening&&attachments.some(a=>/\.(?:jpe?g|png)$/i.test(String(a?.name||'')))&&data.screeningPhotoConsent!=='on'&&data.screeningPhotoConsent!==true)return spc2Error('Confirm permission for private AI photo screening or remove the photos.',422);
  const validated=[];
  for(const a of attachments){
   const filename=String(a.name||'').replace(/[^\w.() -]/g,'_').slice(0,90);
   const mime=/\.pdf$/i.test(filename)?'application/pdf':/\.png$/i.test(filename)?'image/png':/\.jpe?g$/i.test(filename)?'image/jpeg':'';
   if(!mime||typeof a.bytes!=='string'||a.bytes.length>350000||!/^[A-Za-z0-9+/]*={0,2}$/.test(a.bytes))return spc2Error('Only JPG, PNG and PDF attachments up to 256 KB are accepted');
   const binary=atob(a.bytes);
   if(binary.length>262144)return spc2Error('Attachment exceeds 256 KB');
   const magic=mime==='application/pdf'?binary.startsWith('%PDF-'):mime==='image/png'?binary.startsWith('\x89PNG\r\n\x1a\n'):binary.startsWith('\xff\xd8\xff');
   if(!magic)return spc2Error('Attachment content does not match file type');
   validated.push({id:crypto.randomUUID(),filename,mime,bytes:a.bytes});
  }
  const jobId=crypto.randomUUID(),customerKey=Array.from(crypto.getRandomValues(new Uint8Array(32))).map(x=>x.toString(16).padStart(2,'0')).join(''),keyHash=await spc2Hash(customerKey),now=new Date().toISOString();
  const privateDetails=JSON.stringify({name,email,phone,address});
  const statements=[env.DB.prepare('INSERT INTO spc2_jobs(id,industry,title,description,category,city,customer_private,customer_key_hash,bid_limit,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').bind(jobId,industry,title,description,category,city,privateDetails,keyHash,bidLimit,screening?'pending_screening':'open',now,now),...validated.map(a=>env.DB.prepare('INSERT INTO spc2_job_attachments(id,job_id,file_name,content_type,bytes_base64,created_at) VALUES(?,?,?,?,?,?)').bind(a.id,jobId,a.filename,a.mime,a.bytes,now))];
  try{
   if(customerGate)statements.push(await prepareDotCustomerJobLink({env,account:customerGate.account,jobId,customerKey,now}));
   if(screening)statements.push(screeningStatement(env,customerGate,jobId,now));
   if(env.DOT_MANAGER_DUTIES==='1')statements.push(dotPolicyAcceptance(env.DB,{kind:'job',id:jobId,at:now}));
   await env.DB.batch(statements);
  }catch{return spc2Error('Unable to save job. Please retry.',503)}
  if(screening&&ctx?.waitUntil&&(env.DOT_SCREENING_AI_ENABLED==='1'||env.DOT_SITE_B_ROUTINE_AI==='1'&&industry==='construction'&&!validated.length&&customerGate.declared.routineBoardConsent===true||env.DOT_JOB_RATE_RULES==='1'&&!!customerGate.declared.rateInput)){
   ctx.waitUntil(runScreening(env,jobId).catch(()=>{}));
  }
  return spc2Json({jobId,customerKey,...(screening?{status:'pending_screening'}:{})},201);
 }
 const m=route.match(/^\/api\/jobs\/([0-9a-f-]{36})(?:\/(close|fourth))?$/);
 const f=route.match(/^\/api\/jobs\/([0-9a-f-]{36})\/attachments\/([0-9a-f-]{36})$/);
 if(m||f){
  const id=(m||f)[1],key=request.headers.get('x-customer-key')||request.headers.get('x-job-key')||url.searchParams.get('key')||'';
  if(!/^[a-f0-9]{64}$/.test(key))return spc2Error('Private job key required',401);
  const job=await env.DB.prepare('SELECT * FROM spc2_jobs WHERE id=?').bind(id).first();
  if(!job||await spc2Hash(key)!==job.customer_key_hash)return spc2Error('Job not found or access denied',404);
  if(f&&request.method==='GET'){
   const file=await env.DB.prepare('SELECT * FROM spc2_job_attachments WHERE job_id=? AND id=?').bind(id,f[2]).first();
   if(!file)return spc2Error('Attachment not found',404);
   const bytes=Uint8Array.from(atob(file.bytes_base64),c=>c.charCodeAt(0));
   return new Response(bytes,{headers:{'content-type':file.content_type,'content-disposition':'attachment; filename="job-file"','cache-control':'private, no-store','x-content-type-options':'nosniff'}});
  }
  if(m&&request.method==='GET'&&!m[2]){
   const attachments=await env.DB.prepare('SELECT id,file_name,content_type FROM spc2_job_attachments WHERE job_id=?').bind(id).all();
   const count=env.DOT_CONTRACTOR_APPROVED_TERMS==='1'&&job.industry==='construction'?
    (await env.DB.prepare('SELECT COUNT(*) AS n FROM dot_contractor_estimates WHERE job_id=?').bind(id).first())?.n||0:0;
   const siteB=env.DOT_CONTRACTOR_APPROVED_TERMS==='1'&&job.industry==='construction';
   const selected=siteB&&!!await env.DB.prepare('SELECT 1 AS yes FROM dot_contractor_selections WHERE job_id=?').bind(id).first();
   const fourthApproved=siteB&&env.DOT_MANAGER_DUTIES==='1'&&!!await env.DB.prepare('SELECT 1 AS yes FROM dot_site_b_fourth_estimates WHERE job_id=?').bind(id).first();
   return spc2Json({id:job.id,title:job.title,city:job.city,industry:job.industry,status:job.status==='open'&&selected?'selected':job.status,bidLimit:job.bid_limit,fourthApproved,receivedEstimates:count,remainingSlots:selected||job.status!=='open'?0:Math.max(0,job.bid_limit+(fourthApproved?1:0)-count),bids:[],messages:[],selectedProfessional:null,attachments:(attachments.results||[]).map(a=>({id:a.id,name:a.file_name,url:'/api/jobs/'+id+'/attachments/'+a.id+'?key='+encodeURIComponent(key)}))});
  }
  if(m&&m[2]==='fourth'&&request.method==='POST'&&env.DOT_MANAGER_DUTIES==='1'&&env.DOT_CONTRACTOR_APPROVED_TERMS==='1'){
   if(request.headers.get('origin')!==url.origin||request.headers.get('x-customer-key')!==key)return spc2Error('Authorize from your private customer job page.',403);
   let data;try{data=await spc2ReadJson(request,1024)}catch{return spc2Error('Invalid approval.')}
   if(data?.approveFourth!==true)return spc2Error('Explicit approval is required.');
   const r=await env.DB.prepare("INSERT INTO dot_site_b_fourth_estimates(job_id,approved_at,policy_version) "+
    "SELECT j.id,?,? FROM spc2_jobs j JOIN dot_contractor_board_jobs b ON b.job_id=j.id WHERE j.id=? AND j.status='open' AND j.bid_limit=3 "+
    "AND NOT EXISTS(SELECT 1 FROM dot_contractor_selections s WHERE s.job_id=j.id) "+
    "AND (SELECT COUNT(*) FROM dot_contractor_estimates e WHERE e.job_id=j.id)=3 ON CONFLICT(job_id) DO NOTHING")
    .bind(new Date().toISOString(),DOT_POLICY_VERSION,id).run();
   return r?.meta?.changes===1?spc2Json({ok:true,fourthApproved:true}):spc2Error('A fourth estimate is not currently available for this job.',409);
  }
  if(m&&m[2]==='close'&&request.method==='POST'&&job.status==='pending_screening')return spc2Error('This job has not been published. Contact the owner to withdraw the private submission.',409);
  if(m&&m[2]==='close'&&request.method==='POST'){await env.DB.prepare("UPDATE spc2_jobs SET status='closed',updated_at=? WHERE id=? AND status='open'").bind(new Date().toISOString(),id).run();return spc2Json({ok:true})}
  return spc2Error('This action is not available yet',503);
 }
 return null;
}


const spc2Plans=Object.freeze({
 'construction-essential':{industry:'construction',tier:'essential',planId:'P-8HA54058MH7212436NL5EX3Q',amount:'39.00'},
 'construction-professional':{industry:'construction',tier:'professional',planId:'P-1VM79900PL768641SNL5E7KA',amount:'80.00'},
 'construction-elite':{industry:'construction',tier:'elite',planId:'P-1JG93932CP734950ANL5F2DI',amount:'149.00'},
 'automotive-essential':{industry:'automotive',tier:'essential',planId:'P-2K759018XE8664423NL5GR2I',amount:'25.00'},
 'automotive-professional':{industry:'automotive',tier:'professional',planId:'P-38662930HA324233RNL5GVMI',amount:'60.00'},
 'automotive-elite':{industry:'automotive',tier:'elite',planId:'P-8WL58047SB8224218NL5GUEI',amount:'100.00'},
 'contractor-contractor1':{industry:'contractor',tier:'contractor1',planId:'P-78M36146NG2271604NMNCSAQ',amount:'950.00'},
 'contractor-contractor2':{industry:'contractor',tier:'contractor2',planId:'P-7XH35912YY1385600NMNCS4A',amount:'3500.00'},
 'contractor-contractor3':{industry:'contractor',tier:'contractor3',planId:'P-0U451166VU196642YNMNCTWA',amount:'10000.00'},
 'bids-monitor':{industry:'bids',tier:'monitor',planId:'P-9V975024UU785202JNMKIZ7I',amount:'399.00'},
 'bids-managed':{industry:'bids',tier:'managed',planId:'P-45S29523112656828NMKI3CY',amount:'1000.00'},
 'bids-executive':{industry:'bids',tier:'executive',planId:'P-2HH129736A541025CNMKIX4A',amount:'1750.00'},
 'business-management-premium':{industry:'business-management',tier:'premium',planId:'P-7DS43719F4730753VNMNCV4Q',amount:'7000.00'},
 'customer-membership':{industry:'customer',tier:'membership',planId:'P-25E59704933434212NMNB4YI',amount:'9.99'}
});
const spc2Clean=(v,n)=>String(v===undefined||v===null?'':v).trim().slice(0,n);
async function spc2ReadJson(request,max=16384){
 if(Number(request.headers.get('content-length')||0)>max)throw Error('Request too large');
 const text=await request.text();
 if(text.length>max)throw Error('Request too large');
 return JSON.parse(text);
}
function spc2PaymentConfig(env){
 return !!(env.PAYPAL_CLIENT_ID&&env.PAYPAL_CLIENT_SECRET&&env.PAYPAL_WEBHOOK_ID&&env.PAYPAL_ENVIRONMENT==='live');
}
async function spc2PayPalProvider(env,endpoint,opt={}){
 const auth=await fetch('https://api-m.paypal.com/v1/oauth2/token',{
  method:'POST',redirect:'manual',headers:{authorization:'Basic '+btoa(env.PAYPAL_CLIENT_ID+':'+env.PAYPAL_CLIENT_SECRET),
   'content-type':'application/x-www-form-urlencoded'},body:'grant_type=client_credentials'});
 if(!auth.ok)throw Error('PayPal authentication failed');
 const token=(await auth.json()).access_token;
 if(!token)throw Error('PayPal token missing');
 const response=await fetch('https://api-m.paypal.com'+endpoint,{
  method:opt.method||'GET',redirect:'manual',headers:{authorization:'Bearer '+token,'content-type':'application/json',...(opt.headers||{})},
  ...(opt.body?{body:JSON.stringify(opt.body)}:{})});
 if(!response.ok)throw Error('PayPal request failed');
 return response.status===204?null:response.json();
}
function spc2PlanForSub(sub){
 const result=Object.values(spc2Plans).find(p=>p.planId===sub.plan_id);
 return result||null;
}
function spc2SubscriptionPaid(sub,plan){
 const paid=sub.billing_info?.last_payment, next=sub.billing_info?.next_billing_time;
 const paymentAt=Date.parse(paid?.time||'');
 return sub.status==='ACTIVE'&&sub.plan_id===plan.planId &&
  paid?.amount?.currency_code==='USD'&&Number(paid.amount.value)===Number(plan.amount)&&
  Number.isFinite(paymentAt)&&paymentAt<=Date.now()+300000&&paymentAt>0 &&
  Number.isFinite(Date.parse(next||''))&&Date.parse(next)>Date.now() &&
  !Number(sub.billing_info?.outstanding_balance?.value||0) &&
  !Number(sub.billing_info?.failed_payments_count||0) &&
  sub.plan_overridden!==true;
}

function spc2PlanTermsMatch(live,plan){
 const billing=live?.billing_cycles||[],cycle=billing[0];
 return live?.id===plan.planId&&live.status==='ACTIVE'&&billing.length===1&&
  cycle?.tenure_type==='REGULAR'&&cycle.total_cycles===0&&
  cycle.frequency?.interval_unit==='MONTH'&&cycle.frequency?.interval_count===1&&
  cycle.pricing_scheme?.fixed_price?.currency_code==='USD'&&
  Number(cycle.pricing_scheme.fixed_price.value)===Number(plan.amount)&&
  !Number(live.payment_preferences?.setup_fee?.value||0)&&!Number(live.taxes?.percentage||0);
}
async function spc2CreateSubscriptionCheckout(request,env){
 if(!spc2PaymentConfig(env))return spc2Error('Automatic PayPal checkout connection is not configured yet',503);
 let body;try{body=await spc2ReadJson(request)}catch{return spc2Error('Invalid checkout request')}
 if(body?.packageKey && /^(customer-membership|contractor-contractor[123]|bids-(monitor|managed|executive)|business-management-premium)$/.test(body.packageKey)){
  if(env.SPC2_SUBJECT_BILLING!=='1'||env.SPC2_BILLING_LIFECYCLE!=='1'||(/^(bids-|business-management-)/.test(body.packageKey)&&env.SPC2_SERVICE_SUBJECT_BILLING!=='1'))return spc2Error('Account checkout not enabled',503);
  try{
   const plan=spc2Plans[body.packageKey];
   const result=await enrollBillingSubject({request,env,packageKey:body.packageKey});
   if(!result.enrollment)return spc2Error(result.code,result.status);
   const e=result.enrollment;
   const live=await spc2PayPalProvider(env,'/v1/billing/plans/'+encodeURIComponent(plan.planId));
   if(!spc2PlanTermsMatch(live,plan))return spc2Error('PayPal plan mismatch',409);
   const existing=await env.DB.prepare('SELECT subscription_id FROM spc2_subject_billing_subscriptions WHERE enrollment_id=?').bind(e.id).first();
   const origin=new URL(request.url).origin;
   const created=existing?null:await spc2PayPalProvider(env,'/v1/billing/subscriptions',{method:'POST',headers:{'PayPal-Request-Id':e.id},body:{plan_id:plan.planId,custom_id:e.id,application_context:{brand_name:'Superior ProConnect',user_action:'SUBSCRIBE_NOW',return_url:origin+'/',cancel_url:origin+'/'}}});
   const subscriptionId=existing?.subscription_id??created?.id;
   if(!/^I-[A-Z0-9]{3,60}$/.test(subscriptionId||''))return spc2Error('Provider subscription could not be verified',503);
   const sub=await spc2PayPalProvider(env,'/v1/billing/subscriptions/'+encodeURIComponent(subscriptionId));
   if(sub?.id!==subscriptionId||sub?.custom_id!==e.id||sub?.plan_id!==plan.planId)return spc2Error('Subscription ownership mismatch',409);
   const binding=existing?await lookupSubjectSubscription({db:env.DB,subscriptionId:sub.id,customId:sub.custom_id,packageKey:e.packageKey,planId:sub.plan_id}):await bindCreatedSubjectSubscription({db:env.DB,enrollment:e,providerSubscription:sub,expectedPlanId:plan.planId,open:env.DOT_SITE_B_OPEN_ENROLLMENT==='1'});
   if(!binding||binding.id!==e.id||sub.plan_id!==plan.planId)return spc2Error('Subscription ownership mismatch',409);
   const href=sub.links?.find(x=>x.rel==='approve')?.href;
   const u=href?new URL(href):null;
   return spc2Json({status:sub.status,checkoutUrl:sub.status==='APPROVAL_PENDING'&&u?.origin==='https://www.paypal.com'&&!u.username&&!u.password?u.href:null});
  }catch{return spc2Error('Account checkout unavailable',503)}
 }
 const requestId=spc2Clean(body?.requestId,36),key=spc2Clean(body?.accessKey,64);
 if(!/^[a-f0-9-]{36}$/.test(requestId)||!/^[a-f0-9]{64}$/.test(key))return spc2Error('Valid application access required',401);
 const record=await env.DB.prepare('SELECT id,industry,tier,access_hash,status,paypal_subscription_id FROM spc2_applications WHERE id=?').bind(requestId).first();
 if(!record||await spc2Hash(key)!==record.access_hash)return spc2Error('Application access denied',403);
 if(record.status==='active')return spc2Json({status:'ACTIVE',message:'Membership already active'});
 const plan=spc2Plans[record.industry+'-'+record.tier];
 if(!plan)return spc2Error('Membership package not found',400);
 try{
  const live=await spc2PayPalProvider(env,'/v1/billing/plans/'+encodeURIComponent(plan.planId));
  if(!spc2PlanTermsMatch(live,plan))
   return spc2Error('PayPal plan terms do not match this monthly membership; no payment started',409);
  let subId=record.paypal_subscription_id;
  if(!subId){
   const origin=new URL(request.url).origin;
   const created=await spc2PayPalProvider(env,'/v1/billing/subscriptions',{
    method:'POST',headers:{'PayPal-Request-Id':record.id},
    body:{plan_id:plan.planId,custom_id:record.id,
     application_context:{brand_name:'Superior ProConnect',user_action:'SUBSCRIBE_NOW',
      return_url:origin+'/#advertise',cancel_url:origin+'/#advertise'}}});
   if(!/^I-[A-Z0-9]+$/.test(created?.id||''))throw Error('Subscription response missing ID');
   subId=created.id;
  }
  const subscription=await spc2PayPalProvider(env,'/v1/billing/subscriptions/'+encodeURIComponent(subId));
  if(subscription?.id!==subId||subscription?.plan_id!==plan.planId||subscription?.custom_id!==record.id)
   return spc2Error('PayPal subscription did not match the selected application',409);
  if(!record.paypal_subscription_id){
   await env.DB.prepare('UPDATE spc2_applications SET paypal_subscription_id=?,payment_status=?,updated_at=? WHERE id=? AND paypal_subscription_id IS NULL')
    .bind(subId,'awaiting_paypal_approval',new Date().toISOString(),record.id).run();
   const persisted=await env.DB.prepare('SELECT paypal_subscription_id FROM spc2_applications WHERE id=?').bind(record.id).first();
   if(persisted?.paypal_subscription_id!==subId)return spc2Error('Checkout is already linked to another attempt',409);
  }
  const approve=subscription.links?.find(x=>x.rel==='approve'),u=approve?.href?new URL(approve.href):null;
  if(subscription.status!=='APPROVAL_PENDING'||!u||u.origin!=='https://www.paypal.com'||u.username||u.password)
   return spc2Json({status:subscription.status||'PENDING',message:'PayPal approval link is unavailable. Review your membership status.'});
  return spc2Json({checkoutUrl:u.href,source:'paypal',status:subscription.status});
 }catch{return spc2Error('PayPal cannot authorize this membership right now; no additional payment was submitted',503)}
}

async function spc2CancelMembership(request,env){
 if(request.headers.get('origin')!==new URL(request.url).origin)return spc2Error('Use the membership workspace',403);
 if(!spc2PaymentConfig(env))return spc2Error('PayPal connection unavailable',503);
 let body;try{body=await spc2ReadJson(request)}catch{return spc2Error('Invalid cancellation request')}
 if(typeof body?.packageKey==='string'){
  if(env.SPC2_SUBJECT_BILLING!=='1'||env.SPC2_BILLING_LIFECYCLE!=='1')return spc2Error('Account cancellation is not enabled',503);
  if(Object.keys(body).sort().join(',')!=='confirm,packageKey'||body.confirm!==true)
   return spc2Error('Explicit cancellation confirmation required',400);
  if(request.headers.get('origin')!==new URL(request.url).origin)return spc2Error('Use the membership workspace',403);
  try{
   const binding=env.SPC2_SUBJECT_GENERATIONS==='1'&&supportsSubjectResubscription(body.packageKey)?
    await ownedLatestSubjectGeneration({request,env,packageKey:body.packageKey}):
    await lookupOwnedSubjectBillingForCancellation({request,env,packageKey:body.packageKey});
   const plan=spc2Plans[body.packageKey];
   if(!binding||!plan||binding.planId!==plan.planId)return spc2Error('Membership not found',404);
   const endpoint='/v1/billing/subscriptions/'+encodeURIComponent(binding.subscriptionId);
   const belongs=sub=>sub?.id===binding.subscriptionId&&sub?.plan_id===binding.planId&&sub?.custom_id===binding.id;
   let sub=await spc2PayPalProvider(env,endpoint);
   if(!belongs(sub))return spc2Error('Subscription ownership mismatch',409);
   if(sub.status!=='CANCELLED'){
    if(!['ACTIVE','SUSPENDED','APPROVED'].includes(sub.status))return spc2Error('Subscription cannot be cancelled in its current state',409);
    try{await spc2PayPalProvider(env,endpoint+'/cancel',{method:'POST',headers:{'PayPal-Request-Id':'c-'+binding.id},body:{reason:'Member requested cancellation'}});}catch{/* Provider state reconciles duplicate or ambiguous submissions. */}
    sub=await spc2PayPalProvider(env,endpoint);
   }
   if(!belongs(sub))return spc2Error('Subscription ownership mismatch',409);
   if(sub.status!=='CANCELLED')return spc2Json({status:'pending_verification'},202);
   return spc2Json({status:'cancelled',message:'Cancellation confirmed. Paid-through access follows the verified billing record.'});
  }catch{return spc2Error('Cancellation could not be verified; check status before retrying',503);}
 }
 const id=spc2Clean(body?.requestId,36),key=spc2Clean(request.headers.get('x-membership-key'),64);
 if(body?.confirm!==true)return spc2Error('Explicit cancellation confirmation required',400);
 if(!/^[0-9a-f-]{36}$/.test(id)||!/^[0-9a-f]{64}$/.test(key))return spc2Error('Member access required',401);
 const record=await env.DB.prepare('SELECT id,industry,tier,access_hash,paypal_subscription_id FROM spc2_applications WHERE id=?').bind(id).first();
 if(!record||await spc2Hash(key)!==record.access_hash)return spc2Error('Membership not found',404);
 const subId=record.paypal_subscription_id,plan=spc2Plans[record.industry+'-'+record.tier];
 if(!plan||!/^I-[A-Z0-9]+$/.test(subId||''))return spc2Error('No linked subscription',409);
 try{
  const endpoint='/v1/billing/subscriptions/'+encodeURIComponent(subId);
  let sub=await spc2PayPalProvider(env,endpoint);
  if(sub.id!==subId||sub.custom_id!==id||sub.plan_id!==plan.planId)return spc2Error('Subscription ownership mismatch',409);
  if(sub.status!=='CANCELLED'){
   if(!['ACTIVE','SUSPENDED','APPROVED'].includes(sub.status))return spc2Error('Subscription cannot be cancelled in its current state',409);
   try{await spc2PayPalProvider(env,endpoint+'/cancel',{method:'POST',headers:{'PayPal-Request-Id':'c-'+id},body:{reason:'Member requested cancellation'}});}catch{/* Recheck the authoritative state before reporting any outcome. */}
   sub=await spc2PayPalProvider(env,endpoint);
  }
  if(sub.id!==subId||sub.custom_id!==id||sub.plan_id!==plan.planId||sub.status!=='CANCELLED')
   return spc2Json({status:'pending_verification',message:'Cancellation not yet confirmed by PayPal'},202);
  return spc2Json({status:'cancelled',subscriptionId:subId,message:'PayPal confirmed cancellation; paid-through access is subject to verified billing records'});
 }catch{return spc2Error('Cancellation could not be verified; check subscription status before retrying',503)}
}

async function spc2SubjectResubscribe(request,env,url,expectedMembershipId){
 if(request.method!=='POST')return spc2Error('POST required',405);
 if(env.SPC2_SUBJECT_RENEWALS!=='1'||env.SPC2_SUBJECT_GENERATIONS!=='1'||env.SPC2_SUBJECT_BILLING!=='1'||env.SPC2_BILLING_LIFECYCLE!=='1')return spc2Error('Replacement checkout not enabled',503);
 if(request.headers.get('origin')!==url.origin||!request.headers.get('content-type')?.startsWith('application/json'))return spc2Error('Use the membership workspace',403);
 if(!spc2PaymentConfig(env))return spc2Error('Payment connection unavailable',503);
 try{
  const data=await spc2ReadJson(request,1500);
  if(!data||Object.keys(data).sort().join(',')!=='confirm,packageKey'||data.confirm!==true||!supportsSubjectResubscription(data.packageKey))
   return spc2Error('Confirm the exact package before resubscribing',400);
  return await startSubjectResubscription({request,env,expectedMembershipId,packageKey:data.packageKey,plan:spc2Plans[data.packageKey],
   provider:(path,options)=>spc2PayPalProvider(env,path,options),termsMatch:spc2PlanTermsMatch});
 }catch{return spc2Error('Replacement could not be verified',503);}
}

async function spc2MembershipApi(request,env,url){
 const path=url.pathname;
 if(path==='/api/membership/resubscribe')return spc2SubjectResubscribe(request,env,url);
 if(!['/api/join','/api/membership/status','/api/membership-checkout','/api/membership/cancel','/api/paypal/webhook'].includes(path))return null;
 if(path==='/api/membership/cancel')return request.method==='POST'?spc2CancelMembership(request,env):spc2Error('POST required',405);
 if(path==='/api/membership-checkout')return request.method==='POST'?spc2CreateSubscriptionCheckout(request,env):spc2Error('POST required',405);
 if(path==='/api/join'){
  if(request.method!=='POST')return spc2Error('POST required',405);
  let data;try{data=await spc2ReadJson(request)}catch{return spc2Error('Invalid or oversized application');}
  if(!data||typeof data!=='object'||Array.isArray(data))return spc2Error('Invalid application');
  if(data.website)return spc2Json({ok:true},202);
  const business=spc2Clean(data.business,100),email=spc2Clean(data.email,180).toLowerCase(),
   city=spc2Clean(data.city,80),phone=spc2Clean(data.phone,32),
   industry=spc2Clean(data.industry,20),tier=spc2Clean(data.membership,20),
   services=spc2Clean(data.services,300),mode=spc2Clean(data.coverageMode,15),
   areas=spc2Clean(mode==='states'?data.coverageStates:data.coverageAreas,400);
  if(industry==='construction'&&data.constructionProviderType==='contractor')
   return spc2Json({error:'Contractors taking on larger construction jobs use Construction Site B.',site:'/contractor-workspace'},422);
  const plan=spc2Plans[industry+'-'+tier],zip=spc2Clean(data.coverageZip,5),radius=Number(data.coverageRadius);
  const locations=areas.split(/[,;\n]+/).map(s=>s.trim()).filter(Boolean).slice(0,25);
  if(!['construction','automotive'].includes(industry)||!plan||business.length<3||city.length<2||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||
     services.length<3||!['cities','radius','states'].includes(mode)||
    (mode==='radius'?(!/^\d{5}$/.test(zip)||![5,10,15,25,50,75,100,150].includes(radius)):!locations.length))
    return spc2Error('Complete the business, membership, email, services and service area fields');
  const at=new Date().toISOString(),id=crypto.randomUUID(),access=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
  const hash=await spc2Hash(access);
  try{
   const applicationInsert=env.DB.prepare('INSERT INTO spc2_applications(id,business,email,city,phone,industry,tier,services_json,coverage_mode,coverage_json,payment_status,status,access_hash,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
   .bind(id,business,email,city,phone,industry,tier,JSON.stringify(services.split(/[,;\n]+/).map(s=>s.trim()).filter(Boolean)),
    mode,JSON.stringify(mode==='radius'?{zip,radius}:{locations}), 'awaiting_paypal','pending',hash,at,at);
   if(env.SPC2_BILLING_LIFECYCLE==='1'){
    await env.DB.batch([applicationInsert,env.DB.prepare('INSERT INTO spc2_billing_bindings(application_id,membership_id,subject_role,subject_id,package_key,created_at) VALUES(?,?,?,?,?,?)').bind(id,crypto.randomUUID(),'professional',id,industry+'-'+tier,Date.now())]);
   }else await applicationInsert.run();
  }catch{return spc2Error('Application could not be saved. Please retry.',503)}
  return spc2Json({ok:true,requestId:id,accessKey:access,packageKey:industry+'-'+tier,
   checkoutUrl:null,
   activation:'pending_payment',automaticCheckoutAvailable:spc2PaymentConfig(env),message:'Application saved. Continue to secure recurring PayPal checkout.'},201);
 }
 if(path==='/api/membership/status'){
  if(request.method!=='GET')return spc2Error('GET required',405);
  const id=spc2Clean(url.searchParams.get('id'),36),key=spc2Clean(request.headers.get('x-membership-key'),64);
  if(!/^[0-9a-f-]{36}$/.test(id)||!/^[a-f0-9]{64}$/.test(key))return spc2Error('Member access required',401);
  const applicant=await env.DB.prepare('SELECT industry,tier,status,payment_status,access_hash FROM spc2_applications WHERE id=?').bind(id).first();
  if(!applicant||await spc2Hash(key)!==applicant.access_hash)return spc2Error('Membership not found',404);
  if(env.SPC2_BILLING_LIFECYCLE==='1'){
   const membership=await env.DB.prepare('SELECT s.status,s.paid_through_at FROM spc2_billing_bindings b JOIN dot_member_subscriptions s ON s.id=b.membership_id WHERE b.application_id=?').bind(id).first();
   const active=!!membership&&['active','canceled','past_due'].includes(membership.status)&&Number(membership.paid_through_at)>Math.floor(Date.now()/1000)&&applicant.payment_status==='confirmed';
   return spc2Json({industry:applicant.industry,tier:applicant.tier,status:membership?.status||'pending',paymentStatus:applicant.payment_status,active,paidThroughAt:membership?.paid_through_at??null},200);
  }
  return spc2Json({industry:applicant.industry,tier:applicant.tier,status:applicant.status,paymentStatus:applicant.payment_status,active:applicant.status==='active'&&applicant.payment_status==='confirmed'},200);
 }
 if(request.method!=='POST')return spc2Error('POST required',405);
 if(!spc2PaymentConfig(env))return spc2Error('PayPal payment verification not configured',503);
 const transmission={};
 for(const [k,h] of Object.entries({transmission_id:'paypal-transmission-id',transmission_time:'paypal-transmission-time',
  transmission_sig:'paypal-transmission-sig',auth_algo:'paypal-auth-algo',cert_url:'paypal-cert-url'})){
  transmission[k]=request.headers.get(h);
  if(!transmission[k])return spc2Error('Missing PayPal signature',400);
 }
 if(!/^https:\/\/api(-m)?\.paypal\.com\//.test(transmission.cert_url))return spc2Error('Untrusted PayPal certificate URL',400);
 let event;try{event=await spc2ReadJson(request,262144)}catch{return spc2Error('Invalid PayPal notification',400)}
 if(!event?.id||!event?.event_type||!event?.resource)return spc2Error('Invalid PayPal event',400);
 let signature;
 try{signature=await spc2PayPalProvider(env,'/v1/notifications/verify-webhook-signature',{method:'POST',
  body:{...transmission,webhook_id:env.PAYPAL_WEBHOOK_ID,webhook_event:event}})}
 catch{return spc2Error('PayPal signature confirmation unavailable',503)}
 if(signature.verification_status!=='SUCCESS')return spc2Error('PayPal signature invalid',403);
 const relevant=['BILLING.SUBSCRIPTION.ACTIVATED','BILLING.SUBSCRIPTION.UPDATED','BILLING.SUBSCRIPTION.SUSPENDED',
  'BILLING.SUBSCRIPTION.CANCELLED','BILLING.SUBSCRIPTION.EXPIRED','BILLING.SUBSCRIPTION.PAYMENT.FAILED',
  'PAYMENT.SALE.COMPLETED','PAYMENT.SALE.REFUNDED','PAYMENT.SALE.REVERSED'];
 if(!relevant.includes(event.event_type))return spc2Json({received:true});
 const id=event.event_type.startsWith('PAYMENT.SALE.')?event.resource.billing_agreement_id:event.resource.id;
 if(!/^I-[A-Z0-9]+$/.test(id||''))return spc2Error('Subscription identifier missing',400);
 let subscription;
 try{subscription=await spc2PayPalProvider(env,'/v1/billing/subscriptions/'+encodeURIComponent(id));}
 catch{return spc2Error('PayPal subscription verification unavailable',503)}
 const plan=spc2PlanForSub(subscription);
 if(!plan||subscription.id!==id)return spc2Json({received:true,activation:'not_matched'});
 let livePlan;
 try{livePlan=await spc2PayPalProvider(env,'/v1/billing/plans/'+encodeURIComponent(plan.planId));}
 catch{return spc2Error('PayPal plan verification unavailable',503)}
 if(!spc2PlanTermsMatch(livePlan,plan))
  return spc2Error('PayPal billing terms do not match the approved plan',409);
 const bound=(await env.DB.prepare('SELECT id,email,industry,tier,paypal_subscription_id FROM spc2_applications WHERE paypal_subscription_id=?')
  .bind(id).all()).results||[];
 const custom=spc2Clean(subscription.custom_id,36);
 if(!bound.length && env.SPC2_SUBJECT_BILLING==='1' && env.SPC2_BILLING_LIFECYCLE==='1' && (['customer','contractor'].includes(plan.industry)||env.SPC2_SERVICE_SUBJECT_BILLING==='1'&&['bids','business-management'].includes(plan.industry))){
  try{
   const packageKey=plan.industry+'-'+plan.tier;
   const renewal=env.SPC2_SUBJECT_GENERATIONS==='1'&&supportsSubjectResubscription(packageKey);
   const scope={db:env.DB,subscriptionId:id,customId:custom,packageKey,planId:plan.planId};
   const binding=renewal?await lookupExactSubjectGeneration(scope):await lookupSubjectSubscription(scope);
   if(!binding)return spc2Error('Verified account binding unavailable',503);
   const now=Date.now(),eventAt=Date.parse(event.create_time||'');
   if(!Number.isSafeInteger(eventAt)||eventAt<=0||eventAt>now+300000)return spc2Error('Invalid provider event time',400);
   const reversal=/SALE\.(REFUNDED|REVERSED)$/.test(event.event_type);
   const prior=await env.DB.prepare('SELECT paid_through_at FROM dot_member_subscriptions WHERE id=?').bind(binding.membershipId).first();
   const next=Date.parse(subscription.billing_info?.next_billing_time||'');
   const generationArgs=[id,custom,packageKey,plan.planId];
   const cursor=prepareBillingEventCursor(env.DB,{subscriptionId:id,eventId:event.id,eventAt,isReversal:reversal,eventType:event.event_type});
   let admission=null;
   if(renewal){
    const historical=await env.DB.prepare('SELECT 1 AS yes WHERE '+historicalSubjectGenerationPredicate).bind(...generationArgs).first();
    if(historical){
     if(reversal){
      const audit=env.DB.prepare(`INSERT OR IGNORE INTO spc2_membership_webhook_events(id,subscription_id,event_type,created_at)
       SELECT ?,?,?,? WHERE ${historicalSubjectGenerationPredicate}`).bind(event.id,id,event.event_type,new Date(now).toISOString(),...generationArgs);
      await env.DB.batch([audit,cursor]);
     }
     return spc2Json({received:true,activation:'historical_unchanged'});
    }
    // Revocation of the current generation must remain possible even when
    // its predecessor later entered dispute; neither one can grant access.
    const stopAccess=reversal||['EXPIRED','CANCELLED','SUSPENDED'].includes(subscription.status)||event.event_type==='BILLING.SUBSCRIPTION.PAYMENT.FAILED';
    admission=stopAccess?latestSubjectGenerationPredicate:currentSubjectGenerationPredicate;
   }
   const cycle=verifiedProviderCycle({event,subscription,plan,now});
   if(event.event_type==='PAYMENT.SALE.COMPLETED'&&!cycle)return spc2Error('Paid cycle not confirmed by the provider',503);
   const lifecycle=membershipLifecycle({providerStatus:subscription.status,eventType:event.event_type,paid:!!cycle&&spc2SubscriptionPaid(subscription,plan),priorPaidThrough:Number(prior?.paid_through_at)*1000,nextBillingAt:next,now});
   const log=env.DB.prepare(`INSERT OR IGNORE INTO spc2_membership_webhook_events(id,subscription_id,event_type,created_at)
    SELECT ?,?,?,?${admission?' WHERE '+admission:''}`).bind(event.id,id,event.event_type,new Date(now).toISOString(),...(admission?generationArgs:[]));
   const projection=prepareSubjectEntitlementProjection(env.DB,{binding,verified:{
    status:lifecycle.status,monthlyCents:Math.round(Number(plan.amount)*100),verifiedAt:now,
    nextBillingAt:Number.isFinite(next)?next:null,paidThroughAt:lifecycle.paidThroughAt,
   },cycle:cycle&&lifecycle.status==='active'&&cycle.periodEndMs===lifecycle.paidThroughAt?cycle:null});
   const receipt=cycle&&lifecycle.active?prepareVerifiedSaleRecord(env.DB,{subscriptionId:id,eventId:event.id,membershipId:binding.membershipId,receipt:cycle.receipt}):null;
   const results=await env.DB.batch([log,cursor,...projection,...(receipt?[receipt]:[])]);
   if(results[0]?.meta?.changes===0){
    const logged=await env.DB.prepare('SELECT id FROM spc2_membership_webhook_events WHERE id=?').bind(event.id).first();
    return logged?spc2Json({received:true,duplicate:true}):spc2Error('Subscription generation changed or is under review',503);
   }
   return spc2Json({received:true,activation:results[2]?.meta?.changes===1?(lifecycle.active?'active':'pending'):'unchanged'});
  }catch{return spc2Error('Account billing update unavailable',503)}
 }
 const matches=bound;
 if(matches.length!==1||matches[0].industry!==plan.industry||matches[0].tier!==plan.tier||
    matches[0].id!==custom||matches[0].paypal_subscription_id!==id)
   return spc2Json({received:true,activation:'no_unique_matching_application'});
 const duplicate=await env.DB.prepare('SELECT id FROM spc2_membership_webhook_events WHERE id=?').bind(event.id).first();
 if(duplicate)return spc2Json({received:true,duplicate:true});
 const application=matches[0],bad=/CANCELLED|SUSPENDED|EXPIRED|PAYMENT\.FAILED|SALE\.(REFUNDED|REVERSED)/.test(event.event_type);
 const now=Date.now(),at=new Date(now).toISOString();
 let active=!bad&&spc2SubscriptionPaid(subscription,plan);
 let paymentStatus=active?'confirmed':bad?'stopped':'awaiting_confirmed_payment',status=active?'active':'pending';
 let projection=[],cursor=null,saleRecord=null,siteACredits=null;
 if(env.SPC2_BILLING_LIFECYCLE==='1'){
  try{
   const eventAt=Date.parse(event.create_time||'');
   if(!Number.isSafeInteger(eventAt)||eventAt<=0||eventAt>now+300000)return spc2Error('Invalid provider event time',400);
   const isReversal=/SALE\.(REFUNDED|REVERSED)$/.test(event.event_type);
   cursor=prepareBillingEventCursor(env.DB,{subscriptionId:id,eventId:event.id,eventAt,isReversal,eventType:event.event_type});
   const binding=await env.DB.prepare('SELECT b.membership_id,s.paid_through_at,s.status FROM spc2_billing_bindings b LEFT JOIN dot_member_subscriptions s ON s.id=b.membership_id WHERE b.application_id=?').bind(application.id).first();
   if(!binding)return spc2Error('Verified membership binding unavailable',503);
   const prior=Number(binding.paid_through_at)*1000;
   const next=Date.parse(subscription.billing_info?.next_billing_time||'');
   const cycle=verifiedProviderCycle({event,subscription,plan,now});
   if(event.event_type==='PAYMENT.SALE.COMPLETED'&&!cycle)return spc2Error('Paid cycle not confirmed by the provider',503);
   const paid=!!cycle&&spc2SubscriptionPaid(subscription,plan);
   // A refunded or reversed cycle requires owner review; unrelated events cannot reactivate it.
   const held=binding.status==='suspended'&&!prior;
   const lifecycle=membershipLifecycle({providerStatus:subscription.status,eventType:event.event_type,paid:paid&&!held,priorPaidThrough:prior,nextBillingAt:next,now});
   active=lifecycle.active;
   status=active?'active':'pending';
   paymentStatus=active?'confirmed':lifecycle.review?'awaiting_confirmed_payment':'stopped';
   projection=await prepareBillingProjection(env.DB,application.id,{packageKey:plan.industry+'-'+plan.tier,packageLabel:plan.industry+' '+plan.tier,siteACreditMode:env.DOT_SITE_A_BOARDS==='1'&&Object.hasOwn(SITE_A_TERMS,plan.industry+'-'+plan.tier),monthlyCents:Math.round(Number(plan.amount)*100),status:held?'suspended':lifecycle.status,nextBillingAt:Number.isFinite(next)?next:null,paidThroughAt:lifecycle.paidThroughAt,verifiedAt:now});
   if(projection.length!==1)return spc2Error('Membership projection unavailable',503);
   if(cycle&&active)saleRecord=prepareVerifiedSaleRecord(env.DB,{subscriptionId:id,eventId:event.id,membershipId:binding.membership_id,receipt:cycle.receipt});
   if(cycle&&active&&env.DOT_SITE_A_BOARDS==='1')siteACredits=prepareVerifiedSiteACredits(env.DB,{membershipId:binding.membership_id,subscriptionId:id,eventId:event.id,packageKey:plan.industry+'-'+plan.tier,cycle});
  }catch{return spc2Error('Membership lifecycle verification unavailable',503)}
 }
 try{
  const log=env.DB.prepare('INSERT OR IGNORE INTO spc2_membership_webhook_events(id,subscription_id,event_type,created_at) VALUES(?,?,?,?)').bind(event.id,id,event.event_type,at);
  const store=env.DB.prepare('UPDATE spc2_applications SET paypal_subscription_id=?,payment_status=?,status=?,updated_at=? WHERE id=? AND changes()=1')
    .bind(id,paymentStatus,status,at,application.id);
  const result=await env.DB.batch(cursor?[log,cursor,...projection,store,...(saleRecord?[saleRecord]:[]),...(siteACredits?[siteACredits]:[])]:[log,store]);
  if(result[0]?.meta?.changes===0)return spc2Json({received:true,duplicate:true});
  if(cursor&&result[1]?.meta?.changes===0)return spc2Json({received:true,activation:'unchanged'});
 }catch{return spc2Error('Subscription update could not be saved',503)}
 return spc2Json({received:true,activation:active?'active':'pending'});
}


async function spc2PublicDirectoryApi(request,env,url){
 if(url.pathname!=='/api/profiles')return null;
 if(request.method!=='GET')return spc2Error('GET required',405);
 try{
  const result=env.SPC2_BILLING_LIFECYCLE==='1'?await env.DB.prepare("SELECT a.id,a.business,a.city,a.industry,a.services_json,a.coverage_mode,a.coverage_json,a.created_at FROM spc2_applications a JOIN spc2_billing_bindings b ON b.application_id=a.id JOIN dot_member_subscriptions s ON s.id=b.membership_id WHERE a.status='active' AND a.payment_status='confirmed' AND s.status IN ('active','canceled','past_due') AND s.paid_through_at>? ORDER BY a.created_at DESC LIMIT 100").bind(Math.floor(Date.now()/1000)).all():await env.DB.prepare("SELECT id,business,city,industry,services_json,coverage_mode,coverage_json,created_at FROM spc2_applications WHERE status='active' AND payment_status='confirmed' ORDER BY created_at DESC LIMIT 100").all();
  const profiles=(result.results||[]).map(row=>{
   const services=JSON.parse(row.services_json||'[]'),coverage=JSON.parse(row.coverage_json||'{}');
   const area=row.coverage_mode==='radius'?(coverage.radius+'-mile radius from ZIP '+coverage.zip):(coverage.locations||[]).join(', ');
   return {id:row.id,name:row.business,city:row.city,industry:row.industry,
     area,services,tagline:'Independent service provider',description:'Contact this professional to discuss service availability.',
     verified:false,featured:false,createdAt:row.created_at};
  });
  const ownerProfile={id:'superior',industry:'construction',ownerListed:true,name:'Superior Maintenance and Remodeling',tagline:'From an idea to a finished improvement.',city:'Fontana',area:'Fontana, California — contact for service coverage',coverageMode:'cities',coverageAreas:[],coverageZip:'',coverageRadius:null,phone:'909-352-3627',website:'https://superior-maintenance-remodeling.indigotune5.chatgpt.site',logo:'/superior-logo.png',description:'Residential and commercial maintenance, painting and remodeling. Contact Superior to discuss the scope, estimate, and availability for your next project.',services:['Painting','Drywall & repairs','Flooring','Kitchens & bathrooms','Doors & windows','Patios & decks','General maintenance','Remodeling'],verified:false,featured:true,createdAt:'2026-11-01T00:00:00.000Z'};
  const automotiveOwnerProfile={"id":"best-wrench-works","logo":"/logos/Best_Wrench_Worx_Original.jpg","industry":"automotive","ownerListed":true,"name":"Best Wrench Worx LLC","city":"Fontana","area":"Fontana, California — contact for service coverage","coverageMode":"cities","coverageAreas":[],"phone":"909-346-9525","tagline":"Automotive repair and maintenance","description":"Contact Best Wrench Worx to discuss automotive repair, maintenance, pricing and availability.","services":["Brakes","Oil service","Transmission service","Alternators & starters","Suspension","Head gaskets","Timing belts & chains","Engine & transmission swaps","Radiators"],"verified":false,"featured":true};
  const ownerProfiles=[ownerProfile,automotiveOwnerProfile];
  return spc2Json({profiles:[...ownerProfiles,...profiles.filter(p=>!ownerProfiles.some(o=>o.id===p.id))]});
 }catch{return spc2Error('Directory temporarily unavailable',503)}
}

// Cloudflare Workers entry point for Superior ProConnect 2.0.
// Fail closed until the existing Node.js routes have been ported and tested.
// Never return fake success for job submissions, payments or membership activation.
export default {
  async scheduled(event,env,ctx) {
    if(env.DOT_SITE_A_BOARDS==='1')ctx.waitUntil(resumeSiteAJobs(env).catch(()=>{}));
    if(env.DOT_SITE_B_ROUTINE_AI==='1'||env.DOT_JOB_RATE_RULES==='1')ctx.waitUntil(resumePaidSiteBRoutineJobs(env).catch(()=>{}));
    if(env.DOT_DAILY_OPERATIONS_ENABLED==='1'||env.DOT_DAILY_OPERATIONS_ENABLED==='true'){
      const now=new Date(event.scheduledTime);
      ctx.waitUntil(recordDotDailyReport(env,{now}));
    }
  },
  async fetch(request, env,ctx) {
    const url = new URL(request.url);
    // Preserve the production retirement: Personal AI lives only in the private Command Center.
    if (/^\/api\/manager\/personal(?:\/|$)/.test(url.pathname))
      return spc2Error('This action is no longer available here.',404);
    { const purchaser=await dotServicePurchaserApi(request,env,url); if(purchaser)return purchaser; }
    { const daily=await ownerDailyOperations(request,env,url); if(daily)return daily; }
    if (url.pathname === '/api/admin/business-manager') return managerBridge(request,env,url);
    if(env.DOT_JOB_SCREENING==='1'&&request.method==='GET'&&['/manager-workspace','/manager-workspace.html','/opportunity/manager','/opportunity/manager/'].includes(url.pathname)){
      const response=await env.ASSETS.fetch(new Request(new URL('/manager-workspace',url),request));
      if(response.ok&&response.headers.get('content-type')?.includes('text/html'))return new HTMLRewriter().on('body',{element(el){
        el.append('<p style="margin:1rem"><a href="/proconnect-admin-operations.html">ProConnect jobs, memberships and operations</a></p>',{html:true});
      }}).on('#workspace',{element(el){
        el.append('<details id="dot-manager-construction-tools" hidden><summary>Construction estimating tools</summary><p>Measure and estimate without calling a paid model. Rates must be approved before a price is shown.</p><div id="dot-manager-estimate-form"></div><p id="dot-manager-estimate-status" role="status"></p></details><script src="/dot-manager-construction-panel.js" defer></script>',{html:true});
      }}).transform(response);
      return response;
    }
    if (url.pathname.startsWith('/api/manager/')) return managerApi(request,env);
    if (['/opportunity/manager','/opportunity/manager/'].includes(url.pathname) && ['GET','HEAD'].includes(request.method)) {
      return env.ASSETS.fetch(new Request(new URL('/manager-workspace',url),request));
    }
    if (['/opportunity','/opportunity/','/opportunity.html'].includes(url.pathname) && request.method==='GET') {
      const response=await env.ASSETS.fetch(request);
      if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) return response;
      return new HTMLRewriter().on('body',{element(body) {
        body.append('<script src="/business-manager.js" data-cookie="1" defer></script>'+(env.DOT_JOB_SCREENING==='1'?'<p style="margin:1rem"><a href="/proconnect-admin-operations.html">ProConnect jobs, memberships and operations</a></p>':''),{html:true});
      }}).transform(response);
    }
    { const result=await dotMembershipCenterApi(request,env,url,spc2CancelMembership,spc2PaymentConfig(env)?(req,state,id)=>spc2SubjectResubscribe(req,state,new URL(req.url),id):undefined,spc2PaymentConfig(env)?spc2Plans:undefined); if(result)return result; }
    { const result=await dotJobScreeningApi(request,env,url,ctx); if(result)return result; }
    { const result=await dotSiteAApi(request,env,url);if(result)return result; }
    { const result=await dotDivisionSelectionApi(request,env,url); if(result)return result; }
    { const result=await dotEstimateFeedbackApi(request,env,url); if(result)return result; }
    { const result = await opportunityApi(request,env); if(result)return result; }
    if(env.DOT_CUSTOMER_WORKFLOWS==='1'||env.DOT_JOB_SCREENING==='1'){ const result=await dotCustomerApi(request,env,url); if(result)return result; }
    { const result=await dotContractorApi(request,env,url); if(result)return result; }
    if(env.DOT_PER_PROJECT_WORKFLOWS==='1'){ const result=await dotPerProjectApi(request,env,{customerIdentity:lookupDotCustomer,ownerAuthorized:sessionAuthorized}); if(result)return result; }
    if(env.DOT_BUSINESS_MANAGEMENT_WORKFLOWS==='1'){ const result=await dotBusinessManagementApi(request,env); if(result)return result; }
    const ownerWorkspaces={
      '/contractor-review':'DOT_CONTRACTOR_APPROVED_TERMS',
      '/proconnect-admin-operations':'DOT_JOB_SCREENING',
      '/business-management-owner':'DOT_BUSINESS_MANAGEMENT_WORKFLOWS',
      '/dot-per-project-owner':'DOT_PER_PROJECT_WORKFLOWS'
    };
    const gatedOwner=ownerWorkspaces[url.pathname.replace(/\.html$/,'')];
    if(typeof gatedOwner==='string'){
      if(!['GET','HEAD'].includes(request.method))return spc2Error('Method not allowed.',405);
      if(env[gatedOwner]!=='1')return spc2Error('Not found.',404);
      const gate=new Request(request.url,{headers:request.headers});
      if(!await sessionAuthorized(gate,env)){
        if(url.pathname.startsWith('/proconnect-admin-operations'))return new Response(null,{status:303,headers:{'location':'/opportunity','cache-control':'private, no-store'}});
        return new Response('Sign in to the ProConnect owner workspace at /opportunity.',{status:401,headers:{'cache-control':'private, no-store','content-type':'text/plain; charset=utf-8'}});
      }
      const response=await env.ASSETS.fetch(request);
      const headers=new Headers(response.headers);
      headers.set('cache-control','private, no-store');
      const page=new Response(response.body,{status:response.status,headers});
      if(env.DOT_SITE_B_OPEN_ENROLLMENT==='1'&&response.ok&&headers.get('content-type')?.includes('text/html')){
        return new HTMLRewriter().on('[data-site-b-license-only]',{element(el){el.setAttribute('hidden','');}}).transform(page);
      }
      return page;
    }
    const assetPath=url.pathname.replace(/\.html$/,'').replace(/\/$/,'');
    if(assetPath==='/standards-2026-12-10'&&env.DOT_MANAGER_DUTIES!=='1')return spc2Error('Not found.',404);
    if(assetPath==='/standards'&&env.DOT_MANAGER_DUTIES==='1'&&['GET','HEAD'].includes(request.method)){
      const revised=new URL('/standards-2026-12-10',url);
      return env.ASSETS.fetch(new Request(revised,request));
    }
    if(assetPath==='/membership-credits'){
      if(env.DOT_MEMBERSHIP_CENTER!=='1')return spc2Error('Not found.',404);
      if(!['GET','HEAD'].includes(request.method))return spc2Error('Method not allowed.',405);
      const response=await env.ASSETS.fetch(request),headers=new Headers(response.headers);
      headers.set('cache-control','private, no-store');
      headers.set('content-security-policy',"frame-ancestors 'self'; base-uri 'none'");
      headers.set('referrer-policy','no-referrer');
      return new Response(response.body,{status:response.status,headers});
    }
    const memberPanel={
      '':['#customer-account-panel','customer'],
      '/index':['#customer-account-panel','customer'],
      '/pro':['#workspace','professional'],
      '/contractor-workspace':['#contractor-membership-actions','contractor']
    }[assetPath];
    const memberEntry=env.DOT_MEMBERSHIP_CENTER==='1'&&request.method==='GET'&&
      (memberPanel||assetPath==='/business-management'||assetPath==='/bid-intelligence');
    const publicHomepageOrBid=['','/index','/bid-intelligence'].includes(assetPath);
    const divisionFeedback=env.DOT_ESTIMATE_FEEDBACK==='1'&&env.DOT_DIVISION_ESTIMATE_FEEDBACK==='1';
    if(assetPath==='/estimate-feedback'&&!divisionFeedback)return new Response('Estimate feedback is not available.',{status:503,headers:{'cache-control':'private, no-store'}});
    const contractorFeedback=env.DOT_ESTIMATE_FEEDBACK==='1'&&assetPath==='/contractor-workspace';
    const siteBDuties=env.DOT_MANAGER_DUTIES==='1'&&assetPath==='/contractor-workspace';
    const openSiteB=env.DOT_SITE_B_OPEN_ENROLLMENT==='1'&&assetPath==='/contractor-workspace';
    if(request.method==='GET' && (publicHomepageOrBid||memberEntry||contractorFeedback||siteBDuties||openSiteB||(assetPath==='/pro'&&divisionFeedback))){
      const homepage=assetPath===''||assetPath==='/index';
      const memberMount=memberEntry?(homepage?['#customer-account-panel','customer']:memberPanel):null;
      const scripts=[];
      if(homepage&&env.DOT_DIVISION_SELECTION==='1'&&env.DOT_JOB_SCREENING==='1'&&env.DOT_MANAGER_DUTIES==='1'&&env.SPC2_BILLING_LIFECYCLE==='1')scripts.push('<script src="/dot-division-selection.js" defer></script>');
      if(homepage&&env.DOT_MANAGER_DUTIES==='1')scripts.push('<script src="/dot-policy-acceptance.js" defer></script>');
      if((homepage||assetPath==='/contractor-workspace')&&env.DOT_ESTIMATE_FEEDBACK==='1')scripts.push('<script src="/dot-estimate-feedback.js" defer></script>');
      if(homepage&&env.DOT_SITE_A_BOARDS==='1')scripts.push('<script src="/dot-site-a-customer.js" defer></script>');
      if(homepage&&divisionFeedback)scripts.push('<script src="/dot-division-estimate-feedback.js" defer></script>');
      if(siteBDuties)scripts.push('<script src="/dot-policy-acceptance.js" defer></script>');
      if(homepage&&(env.DOT_CUSTOMER_WORKFLOWS==='1'||env.DOT_JOB_SCREENING==='1'))scripts.push('<script src="/dot-customer-form.js" defer></script>');
      if(homepage&&env.DOT_JOB_SCREENING==='1')scripts.push('<script src="/dot-job-screening-customer.js" defer'+(env.DOT_SITE_B_ROUTINE_AI==='1'?' data-routine-site-b="1"':'')+(env.DOT_JOB_RATE_RULES==='1'?' data-job-rate-rules="1"':'')+'></script>');
      if(homepage&&env.DOT_CONTRACTOR_APPROVED_TERMS==='1')scripts.push('<p class="customer-note"><a href="/contractor-workspace.html">Construction Site B · Larger Construction Jobs</a></p><script src="/dot-contractor-customer.js" defer></script>');
      if(homepage&&env.DOT_BUSINESS_MANAGEMENT_WORKFLOWS==='1')scripts.push('<p class="customer-note"><a href="/business-management.html">Standalone Business Management Package</a></p>');
      if(assetPath==='/bid-intelligence'&&env.DOT_PER_PROJECT_WORKFLOWS==='1')scripts.push('<p class="bid-wrap"><a href="/dot-per-project.html">Calculate and request a Per Project Bid Desk package</a></p>');
      if(memberMount&&memberMount[1]!=='contractor')scripts.push('<script src="/dot-member-center-mount.js" defer></script>');
      if(scripts.length||memberEntry||openSiteB){
        const response=await env.ASSETS.fetch(request);
        if(response.ok&&response.headers.get('content-type')?.includes('text/html')){
          const rewrite=new HTMLRewriter().on('body',{element(body){body.append(scripts.filter(a=>a.startsWith('<script')).join(''),{html:true});}})
            .on(homepage?'.customer-page-heading':'#bid-intake',{element(el){el.append(scripts.filter(a=>a.startsWith('<p')).join(''),{html:true});}});
          if(openSiteB){
            rewrite.on('body',{element(el){el.setAttribute('data-site-b-open','1');}})
              .on('[data-site-b-license-only]',{element(el){el.remove();}})
              .on('[data-site-b-open-only]',{element(el){el.removeAttribute('hidden');}});
          }
          if(memberMount)rewrite.on(memberMount[0],{element(el){
            const role=memberMount[1];
            // Checkout must run in a top-level tab, not the sandboxed embedded Center.
            if(role==='contractor'){
              el.append('<p><a href="/membership-credits?role=contractor">Manage Site B membership, billing &amp; credits</a><br>Use your private contractor key to review available plans, billing or resubscribe.</p>',{html:true});
              return;
            }
            el.append('<details data-member-center="'+role+'"><summary>Membership &amp; Credits Center</summary>'+
              '<p><a href="/membership-credits.html?role='+role+'">Open full Membership &amp; Credits Center</a></p></details>',{html:true});
          }});
          if(memberEntry&&(assetPath==='/pro'||!memberMount)){
            const selector=assetPath==='/pro'?'#signin':assetPath==='/business-management'?'#onboarding':'#bid-intake';
            rewrite.on(selector,{element(el){
              const role=assetPath==='/business-management'?'business-management':assetPath==='/bid-intelligence'?'bids':'professional';
              el.append('<p><a href="/membership-credits.html?role='+role+'">Open Membership &amp; Credits</a></p>',{html:true});
            }});
          }
          if(assetPath==='/pro'&&divisionFeedback)rewrite.on('#signin',{element(el){
            el.append('<p><a href="/estimate-feedback.html">Site A and Automotive estimate feedback</a></p>',{html:true});
          }});
          if(contractorFeedback||siteBDuties)rewrite.on('head',{element(el){
            el.append('<meta name="dot-operational-policy" content="'+(siteBDuties?DOT_POLICY_VERSION:'')+'">',{html:true});
          }});
          return rewrite.transform(response);
        }
        return response;
      }
    }
    if (url.pathname.startsWith('/api/jobs')) { const result = await spc2JobApi(request,env,url,ctx); if(result)return result; }
    { const result = await spc2MembershipApi(request,env,url); if(result)return result; }
    { const result = await spc2PublicDirectoryApi(request,env,url); if(result)return result; }
    if (url.pathname === '/api/health') {
      try {
        await env.DB.prepare('SELECT 1 AS ok').first();
        return Response.json({ok: true, platform: 'cloudflare-workers', database: 'connected',
          apiReady: false, paymentsReady: false, persistenceTestsPassed: false},
          {headers: {'cache-control':'no-store'}});
      } catch {
        return Response.json({ok: false, platform: 'cloudflare-workers', database: 'unavailable',
          apiReady: false, paymentsReady: false}, {status: 503});
      }
    }
    if (url.pathname.startsWith('/api/')) {
      return Response.json({error:'Cloudflare API migration in progress; submissions and payments disabled to protect records.'},
        {status:503, headers:{'cache-control':'no-store'}});
    }
    if (/^\/logos\/Superior_(?:ProConnect_Master|Construction_Network|Automotive_Network)\.jpg$/.test(url.pathname)) {
      return env.ASSETS.fetch(request);
    }
    return env.ASSETS.fetch(request);
  }
};

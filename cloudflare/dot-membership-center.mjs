import { CONTRACTOR_PACKAGES } from '../public/dot-contractor-estimate.mjs';
import { supportsSubjectResubscription } from './spc2-subject-renewal.mjs';
import { lookupDotCustomer } from './dot-customer.mjs';

const PREFIX='/api/membership-center';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const keyfmt=/^[a-f0-9]{64}$/;
const HEADERS={'cache-control':'private, no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'};
const json=(o,status=200)=>Response.json(o,{status,headers:HEADERS});
const fail=(error,status)=>json({error},status);
const hex=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))),b=>b.toString(16).padStart(2,'0')).join('');
const iso=value=>Number.isSafeInteger(value)&&value>0&&value<=253402300799?new Date(value*1000).toISOString():null;
const number=value=>Number.isSafeInteger(value)&&value>=0?value:null;
const diff=(cap,used)=>cap===null||used===null||used>cap?null:cap-used;
const now=()=>Math.floor(Date.now()/1000);
const rows=async stmt=>(await stmt.all())?.results??[];

async function member(request,env){
 const role=request.headers.get('x-membership-role'),key=request.headers.get('x-membership-key')||'';
 if(!keyfmt.test(key)||!['customer','professional','contractor','bids','business-management'].includes(role))return null;
 if(role==='customer'){
   const alias=new Request(request.url,{headers:{'x-customer-account':key}});
   const row=await lookupDotCustomer(alias,env);
   return row?.id?{role,id:row.id}:null;
 }
 if(['bids','business-management'].includes(role)){
  if(env.SPC2_SERVICE_SUBJECT_BILLING!=='1'||env.DOT_SERVICE_PURCHASER_IDENTITY!=='1')return null;
  const record=await env.DB.prepare("SELECT id FROM dot_service_purchasers WHERE role=? AND key_hash=? AND state='approved'").bind(role,await hex(key)).first();
  return record?.id?{role,id:record.id}:null;
 }
 const sql=role==='contractor'?'SELECT id FROM dot_contractor_profiles WHERE key_hash=?':'SELECT id FROM spc2_applications WHERE access_hash=?';
 // Authentication is independent from billing: canceled members keep read-only access to their own records.
 const record=await env.DB.prepare(sql).bind(await hex(key)).first();
 return record?.id?{role,id:record.id}:null;
}

async function readSiteB(db,m,at){
 const pkg=Object.hasOwn(CONTRACTOR_PACKAGES,m.package_key)?CONTRACTOR_PACKAGES[m.package_key]:null;
 if(!pkg||m.subject_role!=='contractor')return null;
 const period=await db.prepare(
   "SELECT e.id,e.period_start,e.period_end FROM dot_member_site_b_cycles l JOIN dot_contractor_entitlements e ON e.id=l.entitlement_id "+
   "WHERE l.membership_id=? AND e.contractor_id=? AND e.tier=? AND e.status='active' AND e.period_start<=? AND e.period_end>? LIMIT 1"
 ).bind(m.id,m.subject_id,m.package_key,at,at).first();
 if(!period)return null;
 const [totals,history]=await Promise.all([
   db.prepare('SELECT COUNT(*) AS n FROM dot_contractor_estimates WHERE entitlement_id=?').bind(period.id).first(),
   rows(db.prepare('SELECT q.created_at,b.public_title,q.job_id FROM dot_contractor_estimates q JOIN dot_contractor_board_jobs b ON b.job_id=q.job_id WHERE q.entitlement_id=? ORDER BY q.created_at DESC LIMIT 50').bind(period.id))
 ]);
 const used=number(totals?.n);
 return {included:pkg.limit,used,remaining:diff(pkg.limit,used),purchased:null,purchasedUsed:null,purchasedRemaining:null,
   renewsAt:m.status==='active'&&m.next_billing_at===period.period_end?iso(period.period_end):null,
   usage:history.map(r=>({at:iso(r.created_at),project:r.public_title,projectRef:r.job_id,quantity:1,source:'included'}))};
}
async function readLedger(db,m,at){
 const periods=await rows(db.prepare('SELECT * FROM dot_member_credit_periods WHERE membership_id=? AND period_start<=? AND period_end>? LIMIT 2').bind(m.id,at,at));
 if(periods.length!==1)return null;
 const period=periods[0];
 const [sums,usage]=await Promise.all([
   rows(db.prepare('SELECT source,SUM(quantity) AS n FROM dot_member_credit_usage WHERE period_id=? GROUP BY source').bind(period.id)),
   rows(db.prepare('SELECT source,occurred_at,quantity,project_label,project_ref FROM dot_member_credit_usage WHERE period_id=? ORDER BY occurred_at DESC,id DESC LIMIT 50').bind(period.id))
 ]);
 const included=number(period.included_units),purchased=number(period.purchased_units);
 const used=included===null?null:number(sums.find(r=>r.source==='included')?.n??0);
 const purchasedUsed=purchased===null?null:number(sums.find(r=>r.source==='purchased')?.n??0);
 return {included,used,remaining:diff(included,used),purchased,purchasedUsed,purchasedRemaining:diff(purchased,purchasedUsed),renewsAt:iso(period.renews_at),
   usage:usage.map(r=>({at:iso(r.occurred_at),project:r.project_label,projectRef:r.project_ref,quantity:r.quantity,source:r.source}))};
}
function subjectCancellationEnabled(env,m,handler){
 return typeof handler==='function'&&env.SPC2_SUBJECT_BILLING==='1'&&env.SPC2_BILLING_LIFECYCLE==='1'&&
  (env.SPC2_SERVICE_SUBJECT_BILLING==='1'&&(m.subject_role==='bids'&&['bids-monitor','bids-managed','bids-executive'].includes(m.package_key)||m.subject_role==='business-management'&&m.package_key==='business-management-premium')||
   m.subject_role==='customer'&&m.package_key==='customer-membership'||
   m.subject_role==='contractor'&&Object.hasOwn(CONTRACTOR_PACKAGES,m.package_key));
}
function directResubscribe(env,m,renew){
 return typeof renew==='function'&&env.SPC2_SUBJECT_RENEWALS==='1'&&env.SPC2_SUBJECT_GENERATIONS==='1'&&
  env.SPC2_SUBJECT_BILLING==='1'&&env.SPC2_BILLING_LIFECYCLE==='1'&&supportsSubjectResubscription(m.package_key)&&
  (m.subject_role==='customer'&&m.package_key==='customer-membership'||m.subject_role==='contractor'&&Object.hasOwn(CONTRACTOR_PACKAGES,m.package_key))&&
  ['canceled','expired'].includes(m.status)&&(m.paid_through_at==null||Number.isSafeInteger(m.paid_through_at)&&m.paid_through_at<=now());
}
function available(env,m,creditCycle,handler,renew){
 const ready=typeof env.MEMBERSHIP_ACTIONS?.fetch==='function';
 return {cancel:(subjectCancellationEnabled(env,m,handler)||ready&&m.allow_cancel===1)&&['active','past_due','suspended'].includes(m.status),
   resubscribe:directResubscribe(env,m,renew)||ready&&m.allow_resubscribe===1&&['canceled','expired'].includes(m.status),
   buyCredits:ready&&m.allow_credit_purchase===1&&m.status==='active'&&m.credit_mode==='ledger'&&creditCycle?.purchased!=null};
}
function benefits(m){
 if(m.subject_role==='contractor'&&Object.hasOwn(CONTRACTOR_PACKAGES,m.package_key)){
   const p=CONTRACTOR_PACKAGES[m.package_key];
   return [...p.features,p.estimates+' per billing cycle','Exclusive '+p.label+' job board'];
 }
 return JSON.parse(m.benefits_json||'[]').filter(x=>typeof x==='string'&&x.trim()&&x.length<=240).slice(0,20);
}
const credits=(db,m,at)=>m.credit_mode==='site_b'?readSiteB(db,m,at):m.credit_mode==='ledger'?readLedger(db,m,at):null;
async function usageHistory(db,m){
 if(m.credit_mode==='site_b'){
  if(m.subject_role!=='contractor'||!Object.hasOwn(CONTRACTOR_PACKAGES,m.package_key))return null;
  const list=await rows(db.prepare(
    'SELECT q.created_at,b.public_title,q.job_id FROM dot_member_site_b_cycles l '+
    'JOIN dot_contractor_entitlements e ON e.id=l.entitlement_id JOIN dot_contractor_estimates q ON q.entitlement_id=e.id '+
    'JOIN dot_contractor_board_jobs b ON b.job_id=q.job_id WHERE l.membership_id=? AND e.contractor_id=? AND e.tier=? '+
    'ORDER BY q.created_at DESC,q.id DESC LIMIT 50'
  ).bind(m.id,m.subject_id,m.package_key));
  return list.map(r=>({at:iso(r.created_at),project:r.public_title,projectRef:r.job_id,quantity:1,source:'included'}));
 }
 if(m.credit_mode==='ledger'){
  const list=await rows(db.prepare(
    'SELECT u.occurred_at,u.project_label,u.project_ref,u.quantity,u.source FROM dot_member_credit_usage u '+
    'JOIN dot_member_credit_periods p ON p.id=u.period_id WHERE p.membership_id=? ORDER BY u.occurred_at DESC,u.id DESC LIMIT 50'
  ).bind(m.id));
  return list.map(r=>({at:iso(r.occurred_at),project:r.project_label,projectRef:r.project_ref,quantity:r.quantity,source:r.source}));
 }
 return null;
}
async function projectMembership(env,m,at,handler,renew){
 const [history,creditCycle,creditUsageHistory]=await Promise.all([
  rows(env.DB.prepare('SELECT id,posted_at,amount_cents,currency,status,receipt_ref FROM dot_member_billing_records WHERE membership_id=? ORDER BY posted_at DESC,id DESC LIMIT 36').bind(m.id)),
  credits(env.DB,m,at),usageHistory(env.DB,m)
 ]);
 return {id:m.id,packageKey:m.package_key,label:m.package_label,monthlyCents:m.monthly_cents,status:m.status,
  nextBillingAt:iso(m.next_billing_at),paidThroughAt:iso(m.paid_through_at),verifiedAt:iso(m.verified_at),benefits:benefits(m),creditMode:m.credit_mode,
  actions:available(env,m,creditCycle,handler,renew),creditCycle,creditUsageHistory,
  billingHistory:history.map(r=>({at:iso(r.posted_at),amountCents:r.amount_cents,currency:r.currency,status:r.status,
    receiptPath:env.MEMBERSHIP_DOCUMENTS?.fetch&&r.receipt_ref&&uuid.test(r.id)?PREFIX+'/'+m.id+'/receipts/'+r.id:null}))};
}
async function actionBody(request){
 const type=request.headers.get('content-type')?.split(';')[0].trim();
 if(type!=='application/json'||!request.body)return null;
 const rd=request.body.getReader();let size=0,s='';
 const decoder=new TextDecoder();
 for(;;){const {done,value}=await rd.read();if(done)break;size+=value.byteLength;if(size>1024){await rd.cancel();return null;}s+=decoder.decode(value,{stream:true});}
 try{
  const data=JSON.parse(s+decoder.decode());
  if(!data||Object.keys(data).sort().join(',')!=='action,requestId'||!uuid.test(data.requestId)||!['cancel','resubscribe','buyCredits'].includes(data.action))return null;
  return data;
 }catch{return null;}
}
async function relayAction(request,env,m,url,handler,renew){
 if(request.headers.get('origin')!==url.origin)return fail('Open your dashboard to make a change.',403);
 const body=await actionBody(request);
 if(!body)return fail('Invalid action request.',400);
 const permitted=available(env,m,body.action==='buyCredits'?await credits(env.DB,m,now()):null,handler,renew);
 if(!permitted[body.action])return fail('This action is not available for this membership.',409);
 if(body.action==='cancel'&&subjectCancellationEnabled(env,m,handler)){
  const key=request.headers.get('x-membership-key');
  const header=m.subject_role==='customer'?'x-customer-account':m.subject_role==='contractor'?'x-contractor-key':'x-service-purchaser-key';
  const result=await handler(new Request(new URL('/api/membership/cancel',url),{method:'POST',
   headers:{origin:url.origin,'content-type':'application/json',[header]:key},
   body:JSON.stringify({packageKey:m.package_key,confirm:true})}),env);
  if(result.status===200&&(await result.json())?.status==='cancelled')return json({state:'accepted'},202);
  if(result.status===202)return fail('Provider confirmation is pending. Check membership status before retrying.',409);
  return fail('Cancellation was not confirmed through the provider.',result.status>=500?503:409);
 }
 if(body.action==='resubscribe'&&directResubscribe(env,m,renew)){
  const header=m.subject_role==='customer'?'x-customer-account':'x-contractor-key';
  const result=await renew(new Request(new URL('/api/membership/resubscribe',url),{method:'POST',
   headers:{origin:url.origin,'content-type':'application/json',[header]:request.headers.get('x-membership-key')},
   body:JSON.stringify({packageKey:m.package_key,confirm:true})}),env,m.id);
  if(result.status!==200)return fail('Replacement checkout was not confirmed. No additional payment was approved.',result.status>=500?503:409);
  try{
   const data=await result.json(),target=new URL(data.checkoutUrl);
   if(data.status==='APPROVAL_PENDING'&&target.origin==='https://www.paypal.com'&&!target.username&&!target.password)
    return json({state:'checkout_required',checkoutUrl:target.href});
  }catch{/* Unverified links must not be exposed. */}
  return fail('A verified approval link is not available.',409);
 }
 const receipt=await env.MEMBERSHIP_ACTIONS.fetch(new Request('https://membership-actions.internal/v1/action',{
  method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({membershipId:m.id,packageKey:m.package_key,subjectRole:m.subject_role,subjectId:m.subject_id,...body})
 }));
 if(![200,202].includes(receipt.status))return fail('Action not confirmed. Check your dashboard before retrying.',503);
 const result=await receipt.json();
 if(body.action==='cancel'&&result?.state==='accepted')return json({state:'accepted'},202);
 if(result?.state==='confirmation_required'&&typeof result.nextPath==='string'&&/^\/billing\/review\/[a-f0-9-]{36}$/.test(result.nextPath))
  return json({state:'confirmation_required',nextPath:result.nextPath});
 return fail('Action not confirmed. Check your dashboard before retrying.',503);
}
async function document(env,m,id){
 if(typeof env.MEMBERSHIP_DOCUMENTS?.fetch!=='function')return fail('Receipt unavailable.',404);
 const row=await env.DB.prepare('SELECT receipt_ref FROM dot_member_billing_records WHERE id=? AND membership_id=? AND receipt_ref IS NOT NULL').bind(id,m.id).first();
 if(!row)return fail('Receipt unavailable.',404);
 const file=await env.MEMBERSHIP_DOCUMENTS.fetch(new Request('https://membership-documents.internal/v1/receipt',{
  method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({membershipId:m.id,receiptRef:row.receipt_ref})
 }));
 if(file.status!==200||file.headers.get('content-type')?.split(';')[0]!=='application/pdf'||!file.body)return fail('Receipt unavailable.',503);
 return new Response(file.body,{headers:{...HEADERS,'content-type':'application/pdf','content-disposition':'attachment; filename="membership-receipt.pdf"'}});
}
async function checkoutChoices(env,identity,memberships,plans){
 if(!plans||env.SPC2_SUBJECT_BILLING!=='1'||env.SPC2_BILLING_LIFECYCLE!=='1')return [];
 let keys=[],names={};
 if(identity.role==='customer'){
  keys=['customer-membership'];names={'customer-membership':'Customer Membership'};
 }else if(identity.role==='contractor'){
  if(env.DOT_SITE_B_OPEN_ENROLLMENT==='1'){
   const profile=await env.DB.prepare("SELECT id FROM dot_contractor_profiles WHERE id=? AND review_state<>'rejected'").bind(identity.id).first();
   if(!profile)return [];
   keys=Object.keys(CONTRACTOR_PACKAGES);
  }else{
  const state=await env.DB.prepare(`SELECT p.license_scopes, COALESCE((SELECT MAX(CASE e.package_key
    WHEN 'contractor-contractor1' THEN 1 WHEN 'contractor-contractor2' THEN 2 WHEN 'contractor-contractor3' THEN 3 ELSE 0 END)
    FROM spc2_subject_billing_enrollments e JOIN spc2_subject_billing_subscriptions b ON b.enrollment_id=e.id
    WHERE e.subject_role='contractor' AND e.subject_id=p.id),0) AS rank
    FROM dot_contractor_profiles p WHERE p.id=? AND p.review_state='approved' AND p.license_until>?`).bind(identity.id,now()).first();
  let scopes=[];try{scopes=JSON.parse(state?.license_scopes||'[]');}catch{/* invalid license data */}
  if(!state||!Array.isArray(scopes)||!scopes.length)return [];
  keys=[1,2,3].filter(n=>n>=state.rank).map(n=>'contractor-contractor'+n);
  }
  names=Object.fromEntries(keys.map(k=>[k,CONTRACTOR_PACKAGES[k]?.label]));
 }else if(['bids','business-management'].includes(identity.role)&&env.SPC2_SERVICE_SUBJECT_BILLING==='1'){
  const purchaser=await env.DB.prepare("SELECT package_key FROM dot_service_purchasers WHERE id=? AND role=? AND state='approved'").bind(identity.id,identity.role).first();
  names={'bids-monitor':'Opportunity Monitor','bids-managed':'Managed Bid Desk','bids-executive':'Executive Bid Desk','business-management-premium':'Business Management Package'};
  if(purchaser&&Object.hasOwn(names,purchaser.package_key))keys=[purchaser.package_key];
 }
 const seen=new Set(memberships.map(m=>m.package_key));
 return keys.filter(k=>!seen.has(k)&&Object.hasOwn(plans,k)&&names[k])
  .map(k=>({packageKey:k,label:names[k],monthlyCents:Math.round(Number(plans[k].amount)*100)}));
}
export async function dotMembershipCenterApi(request,env,url=new URL(request.url),subjectCancel,subjectRenew,checkoutPlans){
 if(url.pathname!==PREFIX&&!url.pathname.startsWith(PREFIX+'/'))return null;
 if(env.DOT_MEMBERSHIP_CENTER!=='1'||!env.DB)return fail('Membership & Credits Center is not available.',503);
 try{
  const identity=await member(request,env);
  if(!identity)return fail('Sign in with your private account key.',401);
  if(url.pathname===PREFIX){
    if(request.method!=='GET')return fail('Method not allowed.',405);
    const list=await rows(env.DB.prepare('SELECT * FROM dot_member_subscriptions WHERE subject_role=? AND subject_id=? ORDER BY package_label,id LIMIT 40').bind(identity.role,identity.id));
    return json({memberships:await Promise.all(list.map(m=>projectMembership(env,m,now(),subjectCancel,subjectRenew))),checkoutOptions:await checkoutChoices(env,identity,list,checkoutPlans)});
  }
  const [id,what,billingId,...rest]=url.pathname.slice(PREFIX.length+1).split('/');
  if(rest.length||!uuid.test(id)||!(what==='actions'&&!billingId||what==='receipts'&&uuid.test(billingId||'')))return fail('Not found.',404);
  const m=await env.DB.prepare('SELECT * FROM dot_member_subscriptions WHERE id=? AND subject_role=? AND subject_id=?').bind(id,identity.role,identity.id).first();
  if(!m)return fail('Not found.',404);
  if(what==='actions'&&request.method==='POST')return await relayAction(request,env,m,url,subjectCancel,subjectRenew);
  if(what==='receipts'&&request.method==='GET')return await document(env,m,billingId);
  return fail('Method not allowed.',405);
 }catch{return fail('Verified membership records are temporarily unavailable.',503);}
}

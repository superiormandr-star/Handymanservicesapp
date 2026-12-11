import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
// Always uses local Workerd and synthetic D1. Outbound traffic is intercepted;
// the fixture 'live' config value exercises route gating, not real provider access.
const root=fileURLToPath(new URL('..',import.meta.url));
const deps=createRequire(resolve(process.env.SPC2_VERIFY_TOOLCHAIN||root,'package.json'));
const {Miniflare,convertV4MiniflareOptions}=deps('miniflare');
const {build}=deps('esbuild');
const siteB=process.argv.includes('--site-b');
const siteA=process.argv.includes('--site-a');
const openSiteB=process.argv.includes('--open-site-b');
const ownerToken='synthetic-owner-token-for-isolated-workerd-only',ownerSession='fe'.repeat(32);
const services={
 'bids-monitor':['bids','399.00','P-9V975024UU785202JNMKIZ7I'],
 'bids-managed':['bids','1000.00','P-45S29523112656828NMKI3CY'],
 'bids-executive':['bids','1750.00','P-2HH129736A541025CNMKIX4A'],
 'business-management-premium':['business-management','7000.00','P-7DS43719F4730753VNMNCV4Q']
};
const professionals={
 'construction-essential':['39.00','P-8HA54058MH7212436NL5EX3Q'],
 'construction-professional':['80.00','P-1VM79900PL768641SNL5E7KA'],
 'construction-elite':['149.00','P-1JG93932CP734950ANL5F2DI'],
 'automotive-essential':['25.00','P-2K759018XE8664423NL5GR2I'],
 'automotive-professional':['60.00','P-38662930HA324233RNL5GVMI'],
 'automotive-elite':['100.00','P-8WL58047SB8224218NL5GUEI'],
};
const siteOptions={
 'contractor-contractor1':['950.00','P-78M36146NG2271604NMNCSAQ'],
 'contractor-contractor2':['3500.00','P-7XH35912YY1385600NMNCS4A'],
 'contractor-contractor3':['10000.00','P-0U451166VU196642YNMNCTWA'],
};
const selected=process.argv.find(x=>x.startsWith('--package='))?.slice(10);
if(selected&&![services,professionals,siteOptions].some(o=>Object.hasOwn(o,selected)))throw Error('Unknown fixture package');
const service=Object.hasOwn(services,selected)?services[selected]:null;
const professional=Object.hasOwn(professionals,selected)?professionals[selected]:null;
const siteOption=Object.hasOwn(siteOptions,selected)?siteOptions[selected]:siteB?siteOptions['contractor-contractor1']:null;
const accountHeader=service?'x-service-purchaser-key':professional?'x-membership-key':siteOption?'x-contractor-key':'x-customer-account';
const role=service?service[0]:professional?'professional':siteOption?'contractor':'customer',packageKey=selected??(siteB?'contractor-contractor1':'customer-membership');
const amount=service?service[1]:(professional??siteOption)?.[0]??'9.99',minor=Math.round(Number(amount)*100);
const table=service||professional?'dot_member_subscriptions':siteOption?'dot_contractor_entitlements':'dot_customer_entitlements';
const plan=service?service[2]:(professional??siteOption)?.[1]??'P-25E59704933434212NMNB4YI',paidAt=Date.now()-15000;
const paid=new Date(paidAt).toISOString(),end=new Date(paidAt+30*86400000).toISOString(),id='I-TESTCUSTOMER';
let customer=crypto.randomUUID(),key='cd'.repeat(32);const subscription={id,plan_id:plan,status:'APPROVAL_PENDING',links:[{rel:'approve',href:'https://www.paypal.com/fixture-approval'}]};
const holdPredecessor=process.argv.includes('--renewal-predecessor-held');
const routine=process.argv.includes('--routine-site-b');
const screening=routine||process.argv.includes('--screening');
const renewal=holdPredecessor||process.argv.includes('--renewal')||process.argv.includes('--renewal-ambiguous');
const loseResponse=process.argv.includes('--renewal-ambiguous'),replacementId='I-TESTREPLACEMENT';
let authentic=true,mismatch=true,calls=[],replacementMode=false,replacementCalls=0,replacement=null;
const script=(await build({entryPoints:[root+'/cloudflare/worker.mjs'],bundle:true,write:false,platform:'browser',conditions:['workerd','browser'],format:'esm',target:'es2022'})).outputFiles[0].text;
const fixtureModel={response:{laborCents:2600000,projectCents:3200000,complexity:'complex',materialsSource:'professional',
 evidence:{scope:'clear',measurements:'sufficient',photos:'not_needed'},routine:{estimateFormat:'standard',lowerCents:2800000,upperCents:3600000,trade:'concrete',quantity:4000,unit:'square-feet'}}};
const runtimeScript=routine?script.replace(/export\s*\{\s*([^}]+) as default\s*\};/,(_,name)=>
 `export default {fetch(r,e,c){return ${name.trim()}.fetch(r,{...e,AI:{run:async()=>(${JSON.stringify(fixtureModel)})}},c);},scheduled(t,e,c){return ${name.trim()}.scheduled(t,e,c);}};`):script;
if(routine)assert.notEqual(script,runtimeScript,'fixture must install synthetic model');
const mf=new Miniflare(convertV4MiniflareOptions({workers:[{name:'payment-fixture',modules:true,script:runtimeScript,compatibilityDate:'2026-11-19',
 d1Databases:['DB'],bindings:{SPC2_SUBJECT_RENEWALS:renewal?'1':'0',SPC2_SUBJECT_GENERATIONS:renewal?'1':'0',SPC2_BILLING_LIFECYCLE:'1',SPC2_SUBJECT_BILLING:'1',DOT_MEMBERSHIP_CENTER:'1',DOT_CUSTOMER_WORKFLOWS:'1',DOT_JOB_SCREENING:screening?'1':'0',DOT_SITE_B_ROUTINE_AI:routine?'1':'0',DOT_CONTRACTOR_APPROVED_TERMS:'1',DOT_SITE_A_BOARDS:siteA?'1':'0',DOT_SITE_B_OPEN_ENROLLMENT:openSiteB?'1':'0',SPC2_SERVICE_SUBJECT_BILLING:service?'1':'0',DOT_SERVICE_PURCHASER_IDENTITY:service?'1':'0',
   OPPORTUNITY_OWNER_TOKEN:ownerToken,DOT_CUSTOMER_JOB_KEY_SECRET:'a4'.repeat(32),PAYPAL_CLIENT_ID:'fake',PAYPAL_CLIENT_SECRET:'fake',PAYPAL_WEBHOOK_ID:'fake',PAYPAL_ENVIRONMENT:'live'},
 outboundService:async req=>{
  const u=new URL(req.url);
  assert.equal(u.origin,'https://api-m.paypal.com','all egress must stay inside the fake provider');
  calls.push([req.method,u.pathname]);
  if(u.pathname.endsWith('/token'))return Response.json({access_token:'fixture-not-real'});
  if(u.pathname.endsWith('/verify-webhook-signature'))return Response.json({verification_status:authentic?'SUCCESS':'FAILURE'});
  if(u.pathname.endsWith('/plans/'+plan))return Response.json({id:plan,status:'ACTIVE',billing_cycles:[{tenure_type:'REGULAR',total_cycles:0,frequency:{interval_unit:'MONTH',interval_count:1},pricing_scheme:{fixed_price:{value:amount,currency_code:'USD'}}}]});
  if(u.pathname==='/v1/billing/subscriptions'&&req.method==='POST'){const b=await req.json();assert.equal(req.headers.get('paypal-request-id'),b.custom_id);
   if(replacementMode){
    replacementCalls++;replacement={id:replacementId,plan_id:plan,custom_id:b.custom_id,status:'APPROVAL_PENDING',links:[{rel:'approve',href:'https://www.paypal.com/replacement-fixture'}]};
    return loseResponse?new Response(null,{status:504}):Response.json(replacement);
   }
   subscription.custom_id=b.custom_id;return Response.json(subscription);}
  if(u.pathname.endsWith('/subscriptions/'+id+'/cancel')){assert.equal(req.method,'POST');assert.ok(req.headers.get('paypal-request-id').startsWith('c-'));subscription.status='CANCELLED';return new Response(null,{status:204});}
  if(u.pathname.endsWith('/subscriptions/'+replacementId)&&replacement)return Response.json(replacement);
  if(u.pathname.endsWith('/subscriptions/'+id))return Response.json({...subscription,custom_id:mismatch?crypto.randomUUID():subscription.custom_id});
  return new Response('Unknown fixture', {status:404});
 }
}]}));
try{
 const base=(await mf.ready).origin,db=await mf.getD1Database('DB','payment-fixture');
 const schema=['schema','membership-schema','dot-customer','dot-customer-entitlements','dot-contractor','dot-membership-center','spc2-billing-bindings','spc2-subject-billing','spc2-subject-entitlements','dot-service-purchaser'];
 if(siteA)schema.push('dot-site-a-workflows');
 if(screening)schema.push('dot-job-screening');
 if(routine)schema.push('dot-site-b-routine-routing');
 if(siteOption)schema.push('owner-session-schema');
 if(renewal)schema.push('spc2-subject-renewal');
 const split=String.raw`import sqlite3,json,sys
from pathlib import Path
statements=[]
for f in sys.argv[1:]:
 chunk=''
 for line in Path(f).read_text().splitlines(keepends=True):
  chunk+=line
  if sqlite3.complete_statement(chunk):
   statements.append(chunk.strip());chunk=''
print(json.dumps(statements))`;
 const parts=JSON.parse(execFileSync('python3',['-c',split,...schema.map(n=>root+'/cloudflare/'+n+'.sql')],{encoding:'utf8'}));
 for(const s of parts)await db.prepare(s).run();
 if(routine)await db.prepare('CREATE TABLE IF NOT EXISTS spc2_job_attachments (id TEXT PRIMARY KEY,job_id TEXT,file_name TEXT,content_type TEXT,bytes_base64 TEXT,created_at TEXT)').run();
 const hash=createHash('sha256').update(key).digest('hex');
 if(service){
  await db.prepare("INSERT INTO dot_service_purchasers(id,key_hash,role,package_key,business,state,invited_at,expires_at,changed_at) VALUES(?,?,?,?,?,'invited',?,?,?)")
   .bind(customer,hash,role,packageKey,'Synthetic service purchaser',paidAt,paidAt+86400000,paidAt).run();
  await db.prepare("UPDATE dot_service_purchasers SET state='submitted',requested_scope='Synthetic scoped request',version=2 WHERE id=?").bind(customer).run();
  await db.prepare("UPDATE dot_service_purchasers SET state='approved',version=3 WHERE id=?").bind(customer).run();
 }else if(siteOption){
  const application={providerType:'contractor',business:'Synthetic contractor',email:'contractor@example.invalid',licenseNumber:'123456'};
  const apply=payload=>fetch(base+'/api/dot/contractor/apply',{method:'POST',headers:{origin:base,'content-type':'application/json'},body:JSON.stringify(payload)});
  if(!openSiteB)assert.equal((await apply({...application,providerType:'handyman'})).status,422);
  const opened=await apply(openSiteB?{business:application.business,email:application.email}:application);
  assert.equal(opened.status,201,await opened.clone().text());
  const intake=await opened.json();
  assert.equal(intake.state,openSiteB?'ready':'pending');customer=intake.id;key=intake.accessKey;
  const account=()=>fetch(base+'/api/dot/contractor/account',{headers:{[accountHeader]:key}});
  assert.equal((await (await account()).json()).licenseCurrent,false);
  if(openSiteB){
   const owned=await (await account()).json();
   assert.equal(owned.accountEligible,true);assert.deepEqual(owned.tiers,[]);
   const profile=await db.prepare('SELECT license_no,license_until,license_scopes FROM dot_contractor_profiles WHERE id=?').bind(customer).first();
   assert.deepEqual(profile,{license_no:'',license_until:null,license_scopes:null});
   const board=()=>fetch(base+'/api/dot/contractor/board/'+packageKey,{headers:{[accountHeader]:key}});
   assert.equal((await board()).status,403,'no paid tier yet');
   await db.prepare("UPDATE dot_contractor_profiles SET review_state='rejected' WHERE id=?").bind(customer).run();
   const blocked=await fetch(base+'/api/membership-checkout',{method:'POST',headers:{origin:base,'content-type':'application/json',[accountHeader]:key},body:JSON.stringify({packageKey})});
   assert.equal(blocked.status,403);assert.equal(calls.length,0);
   const bypass=await fetch(base+'/api/dot/contractor/reconsider',{method:'POST',headers:{origin:base,'content-type':'application/json',[accountHeader]:key},body:JSON.stringify({justification:'synthetic restricted account'})});
   assert.equal(bypass.status,409);
   await db.prepare("UPDATE dot_contractor_profiles SET review_state='pending' WHERE id=?").bind(customer).run();
  }else{
  const attempted=await fetch(base+'/api/membership-checkout',{method:'POST',headers:{origin:base,'content-type':'application/json',[accountHeader]:key},body:JSON.stringify({packageKey})});
  assert.equal(attempted.status,403);assert.equal(calls.length,0);
  const digest=s=>createHash('sha256').update(s).digest('hex');
  const validUntil=Math.floor(Date.now()/1000)+86400;
  await db.prepare('INSERT INTO spc2_owner_sessions VALUES(?,?,?)').bind(digest(ownerSession),digest('spc2-session-generation:'+ownerToken),validUntil).run();
  const ownerRoot=base+'/api/dot/contractor/owner/',ownerHeaders={cookie:'__Host-spc2_owner='+ownerSession};
  assert.equal((await fetch(ownerRoot+'applications')).status,401);
  const queue=await fetch(ownerRoot+'applications',{headers:ownerHeaders});
  assert.equal(queue.status,200);assert.equal((await queue.json()).applications[0].id,customer);
  const license=await fetch(ownerRoot+'license',{method:'POST',headers:{...ownerHeaders,origin:base,'content-type':'application/json','x-spc2-session':'1'},body:JSON.stringify({contractorId:customer,decision:'approve',validUntil,scopes:['B'],note:'Synthetic owner-verified license'})});
  assert.equal(license.status,200,await license.clone().text());
  assert.equal((await (await account()).json()).licenseCurrent,true);
  }
 }
 else if(!professional)await db.prepare('INSERT INTO spc2_customer_accounts VALUES(?,?,?,?)').bind(customer,'Synthetic customer',hash,paid).run();
 const row=sql=>db.prepare(sql).first();
 const post=(path,payload,headers={})=>fetch(base+path,{method:'POST',headers:{origin:base,'content-type':'application/json',...headers},body:JSON.stringify(payload)});
 if(professional){
  const [industry,membership]=packageKey.split('-');
  const r=await post('/api/join',{industry,membership,business:'Synthetic professional',city:'Fontana',email:'pro@example.invalid',services:'Fixture services',coverageMode:'cities',coverageAreas:'Fontana'});
  assert.equal(r.status,201,await r.clone().text());const body=await r.json();customer=body.requestId;key=body.accessKey;
 }
 if(!professional){
  const start=await fetch(base+'/api/membership-center',{headers:{'x-membership-role':role,'x-membership-key':key}});
  assert.equal(start.status,200,await start.clone().text());
  const model=await start.json();
  assert.ok(model.checkoutOptions.some(x=>x.packageKey===packageKey&&x.monthlyCents===minor));
  assert.equal(calls.length,0,'viewing available memberships never calls the payment provider');
 }
 const checkout=headers=>post('/api/membership-checkout',professional?{requestId:customer,accessKey:headers[accountHeader]}:{packageKey},headers);
 assert.equal((await checkout({})).status,401);assert.equal(calls.length,0);
 const mismatched=await checkout({[accountHeader]:key}); assert.equal(mismatched.status,409,JSON.stringify({body:await mismatched.clone().text(),calls}));
 assert.equal((await row('SELECT count(*) n FROM spc2_subject_billing_subscriptions')).n,0);
 mismatch=false;
 const good=await checkout({[accountHeader]:key});assert.equal(good.status,200,await good.clone().text());
 assert.equal((await good.json()).checkoutUrl,'https://www.paypal.com/fixture-approval');
 assert.equal((await row(`SELECT count(*) n FROM ${table} WHERE status='active'`)).n,0);
 const paidJob=industry=>post('/api/jobs',{industry,title:'Synthetic project request',description:'Please prepare a private scope for this fictional project.',city:'Fontana',category:'fixture',name:'Synthetic customer',email:'fixture@example.invalid',bidLimit:3,consent:true,rulesAccepted:true,laborCents:30000,jobComplexity:'non-basic',materialsSource:'professional'},{[accountHeader]:key});
 if(!screening&&!siteOption&&!service&&!professional){assert.equal((await paidJob('construction')).status,402);assert.equal((await paidJob('automotive')).status,402);}
 const signed={'paypal-transmission-id':'fixture','paypal-transmission-time':'fixture','paypal-transmission-sig':'fixture','paypal-auth-algo':'fixture','paypal-cert-url':'https://api.paypal.com/fixture'};
 const notify=(eventId,event_type,offset=0,total=amount)=>post('/api/paypal/webhook',{id:eventId,event_type,create_time:new Date(Date.now()+offset).toISOString(),resource:event_type==='PAYMENT.SALE.COMPLETED'?{billing_agreement_id:id,id:'SALE-CUSTOMER1',state:'completed',create_time:paid,amount:{total,currency:'USD'}}:{id,billing_agreement_id:id}},signed);
 subscription.status='ACTIVE';subscription.billing_info={last_payment:{time:paid,amount:{value:amount,currency_code:'USD'}},next_billing_time:end};
 assert.equal((await notify('activated','BILLING.SUBSCRIPTION.ACTIVATED',-3000)).status,200);
 assert.equal((await row(`SELECT count(*) n FROM ${table} WHERE status='active'`)).n,0,'active alone grants nothing');
 authentic=false;assert.equal((await notify('invalid','PAYMENT.SALE.COMPLETED',-2000)).status,403);authentic=true;
 assert.equal((await notify('wrongamount','PAYMENT.SALE.COMPLETED',-2000,'9.98')).status,503);
 const responses=await Promise.all([notify('paid','PAYMENT.SALE.COMPLETED'),notify('paid','PAYMENT.SALE.COMPLETED')]);
 for(const r of responses)assert.equal(r.status,200,await r.clone().text());
 assert.equal((await row(`SELECT count(*) n FROM ${table} WHERE status='active'`)).n,1);
 assert.equal((await row(`SELECT count(*) n FROM dot_member_billing_records WHERE amount_cents=${minor}`)).n,1);
 if(!siteOption&&!service&&!professional){
  for(const industry of ['construction','automotive']){const project=await paidJob(industry);assert.equal(project.status,201,await project.clone().text()); if(screening)assert.equal((await project.json()).status,'pending_screening');}
 }
 if(routine){
  const job=await post('/api/jobs',{industry:'construction',title:'Concrete courtyard replacement',
    description:'Remove the cracked slab and install four thousand square feet of new concrete.',
    city:'Fontana',category:'concrete',name:'Fixture client',email:'fixture@example.invalid',bidLimit:3,consent:true,rulesAccepted:true,
    laborCents:2600000,jobComplexity:'complex',materialsSource:'professional',measurements:'4000 square feet',routineBoardConsent:true},{[accountHeader]:key});
  assert.equal(job.status,201,await job.clone().text());
  const id=(await job.json()).jobId;
  let state;
  for(let i=0;i<30;i++){
   state=await db.prepare('SELECT state,last_actor,last_action FROM dot_job_screening WHERE job_id=?').bind(id).first();
   if(state.state!=='pending'&&state.state!=='reviewed')break;
   await new Promise(resolve=>setTimeout(resolve,30));
  }
  assert.deepEqual(state,{state:'published',last_actor:'manager',last_action:'auto_route'});
  const board=await db.prepare('SELECT tier,public_title,public_scope FROM dot_contractor_board_jobs WHERE job_id=?').bind(id).all();
  assert.equal(board.results.length,1);assert.equal(board.results[0].tier,'contractor-contractor1');
  assert.doesNotMatch(JSON.stringify(board.results),/fixture@example.invalid|Fixture client|courtyard replacement/);
 }
 const dashboard=await fetch(base+'/api/membership-center',{headers:{'x-membership-role':role,'x-membership-key':key}});
 assert.equal(dashboard.status,200,await dashboard.clone().text());
 const dashboardModel=await dashboard.json();
 if(openSiteB&&siteOption){
  const others=Object.keys(siteOptions).filter(k=>k!==packageKey).sort();
  assert.deepEqual(dashboardModel.checkoutOptions.map(o=>o.packageKey).sort(),others);
 }
 const membership=dashboardModel.memberships[0];
 assert.equal(membership.paidThroughAt,new Date(Math.floor(Date.parse(end)/1000)*1000).toISOString());
 if(siteA){
  const row=await db.prepare('SELECT included_units,period_end FROM dot_member_credit_periods WHERE membership_id=?').bind(membership.id).first();
  assert.equal(row.included_units,7);assert.equal(row.period_end,Math.floor(Date.parse(end)/1000));
  const board=await fetch(base+'/api/site-a/board',{headers:{'x-membership-key':key}});
  assert.equal(board.status,200,await board.clone().text());
  assert.equal((await board.json()).remaining,7);
 }
 assert.equal(membership.actions.cancel,!professional);

 if(siteB){
  const prefix='/api/dot/contractor/board/'+packageKey,headers={[accountHeader]:key};
  const ids=[];
  for(let i=0;i<8;i++){
   const id=crypto.randomUUID();ids.push(id);
   await db.prepare("INSERT INTO spc2_jobs(id,industry,title,description,city,customer_private,customer_key_hash,bid_limit,status,created_at,updated_at) VALUES(?,'construction','Fixture scope','Review work area','Fontana',?,'fixture',3,'open',?,?)").bind(id,JSON.stringify({email:'secret@example.invalid'}),paid,paid).run();
   await db.prepare("INSERT INTO dot_contractor_board_jobs VALUES(?,?,'Foundation fixture','Fontana','Inspect foundation.','B',10000,?)").bind(id,packageKey,paidAt).run();
  }
  const board=await fetch(base+prefix,{headers});
  assert.equal(board.status,200,await board.clone().text());
  const list=await board.json();assert.equal(list.jobs.length,8);assert.ok(!JSON.stringify(list).includes('secret@example.invalid'));
  assert.equal((await row('SELECT count(*) n FROM dot_contractor_estimates')).n,0);
  assert.equal((await fetch(base+'/api/dot/contractor/board/contractor-contractor2',{headers})).status,403);
  const estimate={scope:'Fixture scope and materials',materials:'None',signedBy:'Test Contractor',signatureConsent:true,totalCents:10000};
  assert.equal((await post(prefix+'/'+ids[0]+'/estimates',{...estimate,totalCents:4000001},headers)).status,400);
  for(const id of ids.slice(0,7)){
   const response=await post(prefix+'/'+id+'/estimates',estimate,headers);assert.equal(response.status,201,await response.clone().text());
  }
  assert.equal((await post(prefix+'/'+ids[7]+'/estimates',estimate,headers)).status,409);
  assert.equal((await row('SELECT count(*) n FROM dot_contractor_estimates')).n,7);
 }
 const cancel=header=>post('/api/membership/cancel',professional?{requestId:customer,confirm:true}:{packageKey,confirm:true},header);
 assert.equal((await cancel({[accountHeader]:'ab'.repeat(32)})).status,404);
 assert.equal((await cancel({[accountHeader]:key,origin:'https://unauthorized.invalid'})).status,403);
 const cancellationPath='/api/membership-center/'+membership.id+'/actions';
 const cancelFromCenter=(token=key,origin=base)=>post(cancellationPath,{action:'cancel',requestId:crypto.randomUUID()},{'x-membership-role':role,'x-membership-key':token,origin});
 assert.equal((await cancelFromCenter('ab'.repeat(32))).status,401);
 assert.equal((await cancelFromCenter(key,'https://unauthorized.invalid')).status,403);
 const can=professional?await cancel({[accountHeader]:key}):await cancelFromCenter();
 assert.equal(can.status,professional?200:202,await can.clone().text());
 if(!professional)assert.equal((await can.json()).state,'accepted');
 assert.equal((await notify('cancelled','BILLING.SUBSCRIPTION.CANCELLED',500)).status,200);
 assert.equal((await row(`SELECT status FROM ${table}`)).status,service||professional?'canceled':'active','known paid-through preserved after cancellation');
 if(renewal){
  const renewDirect=headers=>post('/api/membership/resubscribe',{packageKey,confirm:true},headers);
  const renew=(headers={},id=membership.id)=>post('/api/membership-center/'+id+'/actions',
    {action:'resubscribe',requestId:crypto.randomUUID()},{'x-membership-role':role,'x-membership-key':headers[accountHeader],...(headers.origin?{origin:headers.origin}:{})});
  assert.equal((await renewDirect({[accountHeader]:'ab'.repeat(32)})).status,403);
  assert.equal((await renew({[accountHeader]:'ab'.repeat(32)})).status,401);
  assert.equal((await renew({[accountHeader]:key,origin:'https://unauthorized.invalid'})).status,403);
  assert.equal((await renew({[accountHeader]:key},crypto.randomUUID())).status,404);
  assert.equal((await renew({[accountHeader]:key})).status,409,'paid-through blocks replacement');
  const elapsed=Math.floor(Date.now()/1000)-2;
  await db.prepare('UPDATE dot_member_subscriptions SET paid_through_at=?').bind(elapsed).run();
  await db.prepare(`UPDATE ${table} SET period_end=?`).bind(elapsed).run();
  replacementMode=true;
  const race=await Promise.all([renew({[accountHeader]:key}),renew({[accountHeader]:key})]);
  assert.equal(replacementCalls,1);
  assert.equal((await row('SELECT count(*) n FROM spc2_subject_renewal_dispatches')).n,1);
  if(loseResponse){
   assert.ok(race.some(r=>r.status===503));
   assert.equal((await renew({[accountHeader]:key})).status,409);
   assert.equal(replacementCalls,1);
   assert.equal((await row('SELECT count(*) n FROM spc2_subject_renewal_links')).n,0);
   assert.equal((await row(`SELECT count(*) n FROM ${table}`)).n,1);
   console.log('Workerd + D1: ambiguous create is durably held, never retried.');
  }else{
   assert.ok(race.some(r=>r.status===200),await Promise.all(race.map(r=>r.clone().text())));
   const replay=await renew({[accountHeader]:key});
   assert.deepEqual(await replay.json(),{state:'checkout_required',checkoutUrl:'https://www.paypal.com/replacement-fixture'});
   assert.equal(replacementCalls,1);
   const oldIdBefore=(await row('SELECT subscription_id FROM spc2_subject_billing_subscriptions')).subscription_id;
   assert.equal(oldIdBefore,id);
   const newPaid=Date.now(),newPaidIso=new Date(newPaid).toISOString();
   replacement.status='ACTIVE';replacement.billing_info={last_payment:{time:newPaidIso,amount:{value:amount,currency_code:'USD'}},next_billing_time:new Date(newPaid+30*86400000).toISOString()};
   const freshNotify=(eventId,event_type)=>post('/api/paypal/webhook',{id:eventId,event_type,create_time:new Date(Date.now()+1000).toISOString(),
    resource:{billing_agreement_id:replacementId,id:'SALE-REPLACEMENT1',state:'completed',create_time:newPaidIso,amount:{total:amount,currency:'USD'}}},signed);
   if(holdPredecessor){
    const oldRefund=await notify('old-hold-before-activation','PAYMENT.SALE.REFUNDED',-8000);
    assert.equal((await oldRefund.json()).activation,'historical_unchanged');
    const blocked=await freshNotify('blocked-first-sale','PAYMENT.SALE.COMPLETED');
    assert.equal(blocked.status,503);
    assert.equal((await row(`SELECT count(*) n FROM ${table} WHERE status='active' AND period_end>unixepoch()`)).n,0);
    console.log('Workerd + D1: predecessor dispute blocks the first replacement activation; no entitlement granted.');
   }else{
   const newPaidResponse=await freshNotify('new-paid','PAYMENT.SALE.COMPLETED');assert.equal(newPaidResponse.status,200,await newPaidResponse.clone().text());
   assert.equal((await newPaidResponse.json()).activation,'active');
   assert.equal((await row(`SELECT count(*) n FROM ${table} WHERE status='active' AND period_end>unixepoch()`)).n,1);
   const oldRefund=await notify('historical-reversal','PAYMENT.SALE.REFUNDED',-8000);assert.equal((await oldRefund.json()).activation,'historical_unchanged');
   assert.equal((await row("SELECT reversal_hold FROM spc2_billing_event_cursors WHERE subscription_id='I-TESTCUSTOMER'")).reversal_hold,1);
   assert.equal((await row(`SELECT count(*) n FROM ${table} WHERE status='active' AND period_end>unixepoch()`)).n,1);
   const newRefund=await freshNotify('current-reversal','PAYMENT.SALE.REFUNDED');
   assert.equal(newRefund.status,200,await newRefund.clone().text());
   assert.equal((await row(`SELECT count(*) n FROM ${table} WHERE status='active' AND period_end>unixepoch()`)).n,0);
   console.log(role+' Workerd + D1: one replacement, immutable old ownership, historical refund audit, active-current refund still revokes.');
   }
  }
 }else{
 const refund=await notify('refund','PAYMENT.SALE.REFUNDED',-8000);assert.equal(refund.status,200,await refund.clone().text());
 assert.equal((await row(`SELECT status FROM ${table}`)).status,service||professional?'suspended':'revoked');
 if(!screening&&!siteOption&&!service&&!professional){assert.equal((await paidJob('construction')).status,402);assert.equal((await paidJob('automotive')).status,402);}
 subscription.status='ACTIVE';
 const retry=await notify('late-sale','PAYMENT.SALE.COMPLETED',2000);assert.equal((await retry.json()).activation,'unchanged');
 console.log(role+' Workerd + D1: gated ownership, provider re-fetch, no unpaid activation, exact amount/signature, duplicate race, billing history, expiry units, cancellation paid-through, refund revocation and late replay verified.');
 }
}finally{await mf.dispose();}

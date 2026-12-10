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
const accountHeader=siteB?'x-contractor-key':'x-customer-account',role=siteB?'contractor':'customer',packageKey=siteB?'contractor-contractor1':'customer-membership',
 amount=siteB?'950.00':'9.99',minor=siteB?95000:999,table=siteB?'dot_contractor_entitlements':'dot_customer_entitlements',
 plan=siteB?'P-78M36146NG2271604NMNCSAQ':'P-25E59704933434212NMNB4YI',paidAt=Date.now()-15000;
const paid=new Date(paidAt).toISOString(),end=new Date(paidAt+30*86400000).toISOString(),id='I-TESTCUSTOMER';
const customer=crypto.randomUUID(),key='cd'.repeat(32),subscription={id,plan_id:plan,status:'APPROVAL_PENDING',links:[{rel:'approve',href:'https://www.paypal.com/fixture-approval'}]};
let authentic=true,mismatch=true,calls=[];
const script=(await build({entryPoints:[root+'/cloudflare/worker.mjs'],bundle:true,write:false,platform:'browser',conditions:['workerd','browser'],format:'esm',target:'es2022'})).outputFiles[0].text;
const mf=new Miniflare(convertV4MiniflareOptions({workers:[{name:'payment-fixture',modules:true,script,compatibilityDate:'2026-11-19',
 d1Databases:['DB'],bindings:{SPC2_BILLING_LIFECYCLE:'1',SPC2_SUBJECT_BILLING:'1',DOT_MEMBERSHIP_CENTER:'1',DOT_CUSTOMER_WORKFLOWS:'1',DOT_CONTRACTOR_APPROVED_TERMS:'1',
   DOT_CUSTOMER_JOB_KEY_SECRET:'a4'.repeat(32),PAYPAL_CLIENT_ID:'fake',PAYPAL_CLIENT_SECRET:'fake',PAYPAL_WEBHOOK_ID:'fake',PAYPAL_ENVIRONMENT:'live'},
 outboundService:async req=>{
  const u=new URL(req.url);
  assert.equal(u.origin,'https://api-m.paypal.com','all egress must stay inside the fake provider');
  calls.push([req.method,u.pathname]);
  if(u.pathname.endsWith('/token'))return Response.json({access_token:'fixture-not-real'});
  if(u.pathname.endsWith('/verify-webhook-signature'))return Response.json({verification_status:authentic?'SUCCESS':'FAILURE'});
  if(u.pathname.endsWith('/plans/'+plan))return Response.json({id:plan,status:'ACTIVE',billing_cycles:[{tenure_type:'REGULAR',total_cycles:0,frequency:{interval_unit:'MONTH',interval_count:1},pricing_scheme:{fixed_price:{value:amount,currency_code:'USD'}}}]});
  if(u.pathname==='/v1/billing/subscriptions'&&req.method==='POST'){const b=await req.json();assert.equal(req.headers.get('paypal-request-id'),b.custom_id);subscription.custom_id=b.custom_id;return Response.json(subscription);}
  if(u.pathname.endsWith('/subscriptions/'+id+'/cancel')){assert.equal(req.method,'POST');assert.ok(req.headers.get('paypal-request-id').startsWith('c-'));subscription.status='CANCELLED';return new Response(null,{status:204});}
  if(u.pathname.endsWith('/subscriptions/'+id))return Response.json({...subscription,custom_id:mismatch?crypto.randomUUID():subscription.custom_id});
  return new Response('Unknown fixture', {status:404});
 }
}]}));
try{
 const base=(await mf.ready).origin,db=await mf.getD1Database('DB','payment-fixture');
 const schema=['schema','membership-schema','dot-customer','dot-customer-entitlements','dot-contractor','dot-membership-center','spc2-billing-bindings','spc2-subject-billing','spc2-subject-entitlements'];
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
 const hash=createHash('sha256').update(key).digest('hex');
 if(siteB)await db.prepare("INSERT INTO dot_contractor_profiles(id,key_hash,business,email,license_no,review_state,license_until,license_scopes,created_at) VALUES(?,?,?,?,?,'approved',?,?,?)").bind(customer,hash,'Synthetic contractor','contractor@example.invalid','FIXTURE-B',Math.floor(Date.now()/1000)+86400,JSON.stringify(['B']),Math.floor(paidAt/1000)).run();
 else await db.prepare('INSERT INTO spc2_customer_accounts VALUES(?,?,?,?)').bind(customer,'Synthetic customer',hash,paid).run();
 const row=sql=>db.prepare(sql).first();
 const post=(path,payload,headers={})=>fetch(base+path,{method:'POST',headers:{origin:base,'content-type':'application/json',...headers},body:JSON.stringify(payload)});
 const checkout=headers=>post('/api/membership-checkout',{packageKey},headers);
 assert.equal((await checkout({})).status,401);assert.equal(calls.length,0);
 const mismatched=await checkout({[accountHeader]:key}); assert.equal(mismatched.status,409,JSON.stringify({body:await mismatched.clone().text(),calls}));
 assert.equal((await row('SELECT count(*) n FROM spc2_subject_billing_subscriptions')).n,0);
 mismatch=false;
 const good=await checkout({[accountHeader]:key});assert.equal(good.status,200,await good.clone().text());
 assert.equal((await good.json()).checkoutUrl,'https://www.paypal.com/fixture-approval');
 assert.equal((await row(`SELECT count(*) n FROM ${table}`)).n,0);
 const paidJob=industry=>post('/api/jobs',{industry,title:'Synthetic project request',description:'Please prepare a private scope for this fictional project.',city:'Fontana',category:'fixture',name:'Synthetic customer',email:'fixture@example.invalid',bidLimit:3,consent:true,rulesAccepted:true,laborCents:30000,jobComplexity:'non-basic',materialsSource:'professional'},{[accountHeader]:key});
 if(!siteB){assert.equal((await paidJob('construction')).status,402);assert.equal((await paidJob('automotive')).status,402);}
 const signed={'paypal-transmission-id':'fixture','paypal-transmission-time':'fixture','paypal-transmission-sig':'fixture','paypal-auth-algo':'fixture','paypal-cert-url':'https://api.paypal.com/fixture'};
 const notify=(eventId,event_type,offset=0,total=amount)=>post('/api/paypal/webhook',{id:eventId,event_type,create_time:new Date(Date.now()+offset).toISOString(),resource:event_type==='PAYMENT.SALE.COMPLETED'?{billing_agreement_id:id,id:'SALE-CUSTOMER1',state:'completed',create_time:paid,amount:{total,currency:'USD'}}:{id,billing_agreement_id:id}},signed);
 subscription.status='ACTIVE';subscription.billing_info={last_payment:{time:paid,amount:{value:amount,currency_code:'USD'}},next_billing_time:end};
 assert.equal((await notify('activated','BILLING.SUBSCRIPTION.ACTIVATED',-3000)).status,200);
 assert.equal((await row(`SELECT count(*) n FROM ${table}`)).n,0,'active alone grants nothing');
 authentic=false;assert.equal((await notify('invalid','PAYMENT.SALE.COMPLETED',-2000)).status,403);authentic=true;
 assert.equal((await notify('wrongamount','PAYMENT.SALE.COMPLETED',-2000,'9.98')).status,503);
 const responses=await Promise.all([notify('paid','PAYMENT.SALE.COMPLETED'),notify('paid','PAYMENT.SALE.COMPLETED')]);
 for(const r of responses)assert.equal(r.status,200,await r.clone().text());
 assert.equal((await row(`SELECT count(*) n FROM ${table} WHERE status='active'`)).n,1);
 assert.equal((await row(`SELECT count(*) n FROM dot_member_billing_records WHERE amount_cents=${minor}`)).n,1);
 if(!siteB){
  for(const industry of ['construction','automotive']){const project=await paidJob(industry);assert.equal(project.status,201,await project.clone().text());}
 }
 const dashboard=await fetch(base+'/api/membership-center',{headers:{'x-membership-role':role,'x-membership-key':key}});
 assert.equal(dashboard.status,200,await dashboard.clone().text());
 const membership=(await dashboard.json()).memberships[0];
 assert.equal(membership.paidThroughAt,new Date(Math.floor(Date.parse(end)/1000)*1000).toISOString());
 assert.equal(membership.actions.cancel,true);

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
 const cancel=header=>post('/api/membership/cancel',{packageKey,confirm:true},header);
 assert.equal((await cancel({[accountHeader]:'ab'.repeat(32)})).status,404);
 assert.equal((await cancel({[accountHeader]:key,origin:'https://unauthorized.invalid'})).status,403);
 const cancellationPath='/api/membership-center/'+membership.id+'/actions';
 const cancelFromCenter=(token=key,origin=base)=>post(cancellationPath,{action:'cancel',requestId:crypto.randomUUID()},{'x-membership-role':role,'x-membership-key':token,origin});
 assert.equal((await cancelFromCenter('ab'.repeat(32))).status,401);
 assert.equal((await cancelFromCenter(key,'https://unauthorized.invalid')).status,403);
 const can=await cancelFromCenter();assert.equal(can.status,202,await can.clone().text());
 assert.equal((await can.json()).state,'accepted');
 assert.equal((await notify('cancelled','BILLING.SUBSCRIPTION.CANCELLED',500)).status,200);
 assert.equal((await row(`SELECT status FROM ${table}`)).status,'active','known paid-through preserved after cancellation');
 const refund=await notify('refund','PAYMENT.SALE.REFUNDED',-8000);assert.equal(refund.status,200,await refund.clone().text());
 assert.equal((await row(`SELECT status FROM ${table}`)).status,'revoked');
 if(!siteB){assert.equal((await paidJob('construction')).status,402);assert.equal((await paidJob('automotive')).status,402);}
 subscription.status='ACTIVE';
 const retry=await notify('late-sale','PAYMENT.SALE.COMPLETED',2000);assert.equal((await retry.json()).activation,'unchanged');
 console.log(role+' Workerd + D1: gated ownership, provider re-fetch, no unpaid activation, exact amount/signature, duplicate race, billing history, expiry units, cancellation paid-through, refund revocation and late replay verified.');
}finally{await mf.dispose();}

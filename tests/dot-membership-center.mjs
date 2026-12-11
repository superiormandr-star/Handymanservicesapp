import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import worker from '../cloudflare/worker.mjs';
const origin='https://center.test', path='/api/membership-center', at=Math.floor(Date.now()/1000);
const k=n=>n.repeat(64);
const hash=s=>createHash('sha256').update(s).digest('hex');

function fixture(t,initial={}){
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
 for(const p of ['schema','dot-customer','membership-schema','dot-contractor','dot-membership-center'])
  sql.exec(readFileSync(new URL('../cloudflare/'+p+'.sql',import.meta.url),'utf8'));
 const DB={prepare(sqlText){return{bind(...values){const stmt=sql.prepare(sqlText);return{
   run:async()=>({meta:stmt.run(...values)}),first:async()=>stmt.get(...values),all:async()=>({results:stmt.all(...values)})};}};}};
 const env={DB,DOT_MEMBERSHIP_CENTER:'1',...initial};
 const add=(role,key)=>{
  const id=randomUUID(), digest=hash(key);
  if(role==='customer')sql.prepare('INSERT INTO spc2_customer_accounts VALUES(?,?,?,?)').run(id,'Test customer',digest,String(at));
  if(role==='professional')sql.prepare("INSERT INTO spc2_applications(id,business,email,city,industry,tier,services_json,coverage_mode,coverage_json,access_hash) VALUES(?,?,?,?,?,'professional','[]','cities','[]',?)").run(id,'Test Pro','pro@test.invalid','Fontana','automotive',digest);
  if(role==='contractor')sql.prepare('INSERT INTO dot_contractor_profiles(id,key_hash,business,email,license_no,created_at) VALUES(?,?,?,?,?,?)').run(id,digest,'Test Contractor','contractor@test.invalid','123456',at);
  return {id,key,role};
 };
 const subscribe=(subject,{key='customer-customer',label='Fixture package',cents=999,status='active',mode='none',cancel=0,resub=0,extra=0}={})=>{
  const id=randomUUID();
  sql.prepare('INSERT INTO dot_member_subscriptions VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
   .run(id,subject.role,subject.id,key,label,cents,status,at+3600,at+3600,at,'["Verified test benefit"]',mode,cancel,resub,extra);
  return id;
 };
 const cycle=(id,{included=null,purchased=null,start=at-3600,end=at+3600,renew=at+3600}={})=>{
  const p=randomUUID();
  sql.prepare('INSERT INTO dot_member_credit_periods VALUES(?,?,?,?,?,?,?)').run(p,id,start,end,renew,included,purchased);return p;
 };
 const used=(period,title,quantity,source='included')=>sql.prepare('INSERT INTO dot_member_credit_usage VALUES(?,?,?,?,?,?,?)')
  .run(randomUUID(),period,source,at-20,quantity,title,randomUUID());
 const bill=(id,ref=null)=>{const item=randomUUID();
  sql.prepare('INSERT INTO dot_member_billing_records VALUES(?,?,?,?,?,?,?,?)').run(item,id,randomUUID(),at-60,999,'USD','paid',ref);
  return item;
 };
 async function call(s,suffix='',{data,status=200,method=data?'POST':'GET',source=origin}={}){
  const r=await worker.fetch(new Request(origin+path+suffix,{method,headers:{
   ...(s?{'x-membership-role':s.role,'x-membership-key':s.key}:{}),
   ...(data?{origin:source,'content-type':'application/json'}:{})},
   body:data?JSON.stringify(data):undefined
  }),env);
  assert.equal(r.status,status,path+suffix+' '+(r.status!==status?await r.text():''));
  assert.match(r.headers.get('cache-control'),/private, no-store/);
  return r;
 }
 const read=async s=>(await(await call(s)).json()).memberships;
 return {sql,env,add,subscribe,cycle,used,bill,call,read};
}

test('verified Membership Center isolates purchases, history, balances and identity namespaces',async t=>{
 const f=fixture(t);
 const customer=f.add('customer',k('a')),pro=f.add('professional',k('a')),second=f.add('customer',k('b'));
 const one=f.subscribe(customer,{key:'bids-permitted-fixture',label:'Bid Desk paid record',cents:100000,mode:'ledger'}),
   two=f.subscribe(customer,{label:'Customer access',mode:'none'}),other=f.subscribe(second,{label:'Not our data'}), proId=f.subscribe(pro,{key:'automotive-pro',label:'Auto Pro',cents:6000,mode:'unknown'});
 const previous=f.cycle(one,{included:10,purchased:1,start:at-7200,end:at-3600});
 f.used(previous,'Earlier private project',3);
 const p=f.cycle(one,{included:7,purchased:2});f.used(p,'Current included project',2);f.used(p,'Purchased project',1,'purchased');
 f.bill(one);f.bill(other,'not-ours');
 const view=await f.read(customer);
 assert.equal(view.length,2);
 const [bid,customerAccess]=view;
 assert.equal(bid.id,one);assert.equal(bid.monthlyCents,100000);
 assert.equal(bid.creditCycle.included,7);
 assert.equal(bid.creditCycle.remaining,5);
 assert.equal(bid.creditCycle.purchasedRemaining,1);
 assert.ok(bid.creditUsageHistory.some(row=>row.project==='Earlier private project'));
 assert.equal(bid.billingHistory.length,1);assert.equal(bid.billingHistory[0].receiptPath,null);
 assert.equal(customerAccess.id,two);assert.equal(customerAccess.creditCycle,null);
 assert.deepEqual((await f.read(pro)).map(r=>r.id),[proId]);
 assert.deepEqual((await f.read(second)).map(r=>r.id),[other]);
 await f.call(null,'',{status:401});
 await f.call(customer,'',{method:'PATCH',status:405});
 await f.call(customer,'/'+other+'/actions',{data:{action:'cancel',requestId:randomUUID()},status:404});
});

test('Site B reads actual signed usage only from the exact paid package and profile',async t=>{
 const f=fixture(t);
 const a=f.add('contractor',k('c')), b=f.add('contractor',k('d'));
 const info=(subject,tier)=>{
  const e=randomUUID();f.sql.prepare("INSERT INTO dot_contractor_entitlements VALUES(?,?,?,?,?,'active')").run(e,subject.id,tier,at-120,at+3600);
  const id=f.subscribe(subject,{key:tier,mode:'site_b',label:tier});
  f.sql.prepare('INSERT INTO dot_member_site_b_cycles VALUES(?,?)').run(id,e);
  return {id,e,tier,subject};
 };
 const a1=info(a,'contractor-contractor1'),a2=info(a,'contractor-contractor2'),b1=info(b,'contractor-contractor1');
 for(const e of [a2,b1]){
  const job=randomUUID();
  f.sql.prepare("INSERT INTO spc2_jobs(id,industry,title,description,city,customer_private,customer_key_hash,bid_limit,created_at,updated_at) VALUES(?,'construction','Private','Private','Fontana','{}','fixture',2,'fixture','fixture')").run(job);
  f.sql.prepare('INSERT INTO dot_contractor_board_jobs VALUES(?,?,?,?,?,?,?,?)').run(job,e.tier,'Anonymized fixture','Fontana','Work scope reviewed','B',50000,at);
  f.sql.prepare('INSERT INTO dot_contractor_estimates (id,job_id,contractor_id,entitlement_id,total_cents,scope,materials,signed_by,line_items,business_name,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
   .run(randomUUID(),job,e.subject.id,e.e,50000,'Private scope', 'Private material estimates','Signer','[]','Fixture',at);
 }
 const list=await f.read(a);
 assert.equal(list.length,2);
 assert.deepEqual(list.map(v=>[v.id,v.creditCycle.remaining,v.creditCycle.used]),[[a1.id,7,0],[a2.id,5,1]]);
 assert.ok(list[1].benefits.includes('Exclusive Contractor 2 job board'));
 assert.equal(list[1].creditUsageHistory.length,1);
 assert.doesNotMatch(JSON.stringify(list),/Private scope|Private material estimates/);
 // A mistaken link to a different contractor fails closed.
 f.sql.prepare('DELETE FROM dot_member_site_b_cycles WHERE membership_id=?').run(b1.id);
 f.sql.prepare('INSERT INTO dot_member_site_b_cycles VALUES(?,?)').run(a2.id,b1.e);
 assert.equal((await f.read(a))[1].creditCycle.used,1);
 assert.equal((await f.read(a))[1].creditUsageHistory.length,1);
});

test('billing actions and receipts require owner, trusted bindings, allowed state and verified record',async t=>{
 const actions=[], documents=[];
 const f=fixture(t,{
  MEMBERSHIP_ACTIONS:{fetch:async req=>{const body=await req.json();actions.push(body);return Response.json(body.action==='cancel'?{state:'accepted'}:{state:'confirmation_required',nextPath:'/billing/review/'+randomUUID()});}},
  MEMBERSHIP_DOCUMENTS:{fetch:async req=>{documents.push(await req.json());return new Response('%PDF- test fixture',{headers:{'content-type':'application/pdf'}});}}
 });
 const user=f.add('customer',k('e')), other=f.add('customer',k('f'));
 const id=f.subscribe(user,{cancel:1,mode:'ledger',extra:1}), past=f.subscribe(user,{status:'canceled',resub:1,mode:'none'});
 const bill=f.bill(id,'internal-receipt-ref');f.cycle(id,{included:10,purchased:0});
 const r=await f.read(user);
 assert.equal(r.find(m=>m.id===id).actions.buyCredits,true);
 assert.equal(r.find(m=>m.id===past).actions.resubscribe,true);
 const path='/'+id+'/actions';
 const req={action:'cancel',requestId:randomUUID()};
 await f.call(user,path,{source:'https://wrong.test',data:req,status:403});
 await f.call(other,path,{data:req,status:404});
 await f.call(user,path,{data:{...req,credits:900},status:400});
 assert.equal(actions.length,0);
 assert.deepEqual(await(await f.call(user,path,{data:req,status:202})).json(),{state:'accepted'});
 assert.equal(actions[0].membershipId,id);
 assert.equal(actions[0].requestId,req.requestId);
 assert.equal((await f.read(user)).find(m=>m.id===id).status,'active');
 const resub=await(await f.call(user,'/'+past+'/actions',{data:{action:'resubscribe',requestId:randomUUID()}})).json();
 assert.match(resub.nextPath,/^\/billing\/review\//);
 const suffix='/'+id+'/receipts/'+bill;
 await f.call(other,suffix,{status:404});
 await f.call(user,'/'+past+'/receipts/'+bill,{status:404});
 assert.equal(documents.length,0);
 const pdf=await f.call(user,suffix);
 assert.equal(pdf.headers.get('content-type'),'application/pdf');
 assert.deepEqual(documents,[{membershipId:id,receiptRef:'internal-receipt-ref'}]);
 f.env.MEMBERSHIP_ACTIONS=null;
 await f.call(user,path,{data:req,status:409});
 f.env.DOT_MEMBERSHIP_CENTER='0';
 await f.call(user,'',{status:503});
});

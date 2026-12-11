import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { dotPerProjectApi } from '../cloudflare/dot-per-project.mjs';
import { dotCustomerApi,lookupDotCustomer } from '../cloudflare/dot-customer.mjs';
import { opportunityApi,sessionAuthorized } from '../cloudflare/opportunity.mjs';
import { perProjectFees,perProjectFeesFromDollars } from '../public/dot-per-project-fees.mjs';

const origin='https://superior-proconnect-2.superiormandr.workers.dev';
const path='/api/bids/per-project';
function makeDb() {
  const local=new DatabaseSync(':memory:',{enableForeignKeyConstraints:true});
  for(const f of ['dot-customer.sql','owner-session-schema.sql','dot-per-project-schema.sql']) {
    local.exec(readFileSync(new URL('../cloudflare/'+f,import.meta.url),'utf8'));
  }
  return {local,prepare(sql){
    return {async all(){return {results:local.prepare(sql).all()};},bind(...params) {
      const stmt=local.prepare(sql);
      return {async first(){return stmt.get(...params)??null;},async run(){return {meta:stmt.run(...params)};},
              async all(){return {results:stmt.all(...params)};}};
    }};
  }};
}
const makeEnv=()=>({DB:makeDb(),DOT_CUSTOMER_JOB_KEY_SECRET:'a'.repeat(64),OPPORTUNITY_OWNER_TOKEN:'test-owner-token-not-for-production'});
const request=(suffix='',key='',options={})=>new Request(origin+path+suffix,{...options,headers:{
  'x-customer-account':key, ...options.headers
}});
const post=(suffix,key,body,from=origin)=>request(suffix,key,{method:'POST',
  headers:{'content-type':'application/json',origin:from},body:body===undefined?undefined:JSON.stringify(body)});
const valid=()=>({submissionId:crypto.randomUUID(),title:'Main Street resurfacing',location:'Fontana, CA',
  scope:'Review the plans and organize the bid package.',bidDueDate:'2027-01-14',projectValueCents:20_000_000});
const call=(request,env)=>dotPerProjectApi(request,env,{customerIdentity:lookupDotCustomer,ownerAuthorized:sessionAuthorized});
async function customer(env,name) {
  const res=await dotCustomerApi(new Request(origin+'/api/customer/account',{method:'POST',
    headers:{origin,'content-type':'application/json'},body:JSON.stringify({name})}),env);
  assert.equal(res.status,201);
  return (await res.json()).key;
}

test('Per Project derives both percentages from integer cents, including the $200,000 example',()=>{
  assert.deepEqual(perProjectFees(20_000_000),{currency:'USD',projectValueCents:20_000_000,
    upfrontCents:200_000,contingentFeeEstimateCents:200_000});
  assert.equal(perProjectFees(149).upfrontCents,1);
  assert.equal(perProjectFees(150).upfrontCents,2);
  for(const n of [0,-1,20.01,'20000000',Infinity,100_000_000_000])assert.throws(()=>perProjectFees(n));
});
test('browser input parses formatted dollars exactly before computing the same fees',()=>{
  assert.deepEqual(perProjectFeesFromDollars('200,000.00'),perProjectFees(20_000_000));
  assert.equal(perProjectFeesFromDollars('1.50').upfrontCents,2);
  for (const raw of ['20,00.00','1e5','-2','12.300','1000000000','\$200000']) {
    assert.throws(()=>perProjectFeesFromDollars(raw));
  }
});
test('authenticated request is durable, own-only, receives no financial status and can be withdrawn',async()=>{
  const env=makeEnv();
  const one=await customer(env,'Demo Builder'),two=await customer(env,'Second Demo Builder');
  const data=valid();
  const first=await call(post('',one,data),env);
  assert.equal(first.status,201);
  assert.equal(first.headers.get('cache-control'),'private, no-store');
  const {project}=await first.json();
  assert.equal(project.status,'requested');
  assert.equal(project.fees.upfrontCents,200_000);
  assert.equal(project.fees.contingentFeeEstimateCents,200_000);
  assert.deepEqual(Object.keys(project).sort(),['awardedValueCents','bidDueDate','createdAt','feeRecords','fees','id','location','scope','status','title','updatedAt'].sort());
  const replay=await call(post('',one,data),env);
  assert.equal(replay.status,200);
  assert.equal((await replay.json()).project.id,project.id);
  const get=await call(request('/'+project.id,one),env);
  assert.equal((await get.json()).project.id,project.id);
  assert.equal((await call(post('',one,{...data,title:'Changed after submit'}),env)).status,409);
  assert.equal((await call(request('/'+project.id,two),env)).status,404);
  assert.equal((await call(post('/'+project.id+'/withdraw',two),env)).status,404);
  assert.deepEqual((await (await call(request('',two),env)).json()).projects,[]);
  const changed=await call(post('/'+project.id+'/withdraw',one),env);
  assert.equal(changed.status,200);
  assert.equal((await changed.json()).project.status,'withdrawn');
  const repeated=await call(post('/'+project.id+'/withdraw',one),env);
  assert.equal((await repeated.json()).project.status,'withdrawn');
  assert.equal((await (await call(request('',one),env)).json()).projects.length,1);
  env.DB.local.close();
});
test('requests fail closed without real customer authorization; fees and status cannot come from client',async()=>{
  const env=makeEnv();
  const one=await customer(env,'Demo Builder');
  assert.equal((await call(request(),env)).status,401);
  assert.equal((await call(post('','f'.repeat(64),valid()),env)).status,401);
  assert.equal((await dotPerProjectApi(request('',one),env)).status,503);
  assert.equal((await call(post('',one,valid(),'https://other.example'),env)).status,403);
  assert.equal((await call(post('',one,{...valid(),status:'paid'}),env)).status,400);
  assert.equal((await call(post('',one,{...valid(),customerId:'spoof'}),env)).status,400);
  assert.equal((await call(post('',one,{...valid(),upfrontCents:0}),env)).status,400);
  assert.equal((await call(post('',one,{...valid(),projectValueCents:'20000000'}),env)).status,400);
  assert.equal((await call(post('',one,{...valid(),bidDueDate:'2027-02-30'}),env)).status,400);
  assert.equal((await call(post('',one,{...valid(),scope:'x'.repeat(9000)}),env)).status,413);
  assert.equal((await call(request('/wrong',one),env)).status,404);
  assert.deepEqual((await (await call(request('',one),env)).json()).projects,[]);
  env.DB.local.close();
});

const ownerPath='/api/owner/bids/per-project';
async function ownerCookie(env) {
  const res=await opportunityApi(new Request(origin+'/api/opportunity/session/login',{
    method:'POST',headers:{origin,'x-spc2-session':'1',authorization:'Bearer '+env.OPPORTUNITY_OWNER_TOKEN}
  }),env);
  assert.equal(res.status,200);
  return res.headers.get('set-cookie').split(';')[0];
}
const ownerReq=(suffix='',cookie='',body,overrides={})=>new Request(origin+ownerPath+suffix,{
  ...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)}),
  headers:{cookie,origin,'content-type':'application/json','x-spc2-session':'1',...overrides}
});
test('only existing owner session can review queue and manually verify the outcome',async()=>{
  const env=makeEnv(), key=await customer(env,'Demo Bid Team');
  const res=await call(post('',key,valid()),env);
  const project=(await res.json()).project;
  const suffix='/'+project.id;
  assert.equal((await call(ownerReq('','',undefined,{'x-customer-account':key}),env)).status,401);
  assert.equal((await call(ownerReq(suffix,'',{status:'awarded',verified:true,verificationReference:'Public notice',awardedValueCents:18_000_000},{'x-customer-account':key}),env)).status,401);
  const cookie=await ownerCookie(env);
  assert.equal((await (await call(ownerReq('',cookie),env)).json()).projects[0].id,project.id);
  assert.equal((await call(ownerReq(suffix,cookie,{status:'awarded',verified:true,verificationReference:'Official award resolution',awardedValueCents:18_000_000}),env)).status,409);
  const advance={status:'in-progress',verified:true,verificationReference:'Reviewed and accepted request'};
  assert.equal((await call(ownerReq(suffix,cookie,{...advance,verified:false}),env)).status,400);
  assert.equal((await call(ownerReq(suffix,cookie,{...advance,status:'paid'}),env)).status,400);
  assert.equal((await call(ownerReq(suffix,cookie,advance,{origin:'https://not-superior.example'}),env)).status,403);
  assert.equal((await call(ownerReq(suffix,cookie,advance,{'x-spc2-session':''}),env)).status,401);
  assert.equal((await call(ownerReq(suffix,cookie,advance),env)).status,200);
  assert.equal((await call(post(suffix+'/withdraw',key),env)).status,409);
  const award={status:'awarded',verified:true,verificationReference:'Official award resolution',awardedValueCents:18_000_000};
  assert.equal((await call(ownerReq(suffix,cookie,{...award,awardedValueCents:'18000000'}),env)).status,400);
  const recorded=await call(ownerReq(suffix,cookie,award),env);
  assert.equal(recorded.status,200);
  const detail=(await recorded.json()).project;
  assert.equal(detail.awardedValueCents,18_000_000);
  assert.deepEqual(detail.feeRecords.map(r=>[r.kind,r.amountCents,r.state]),
    [['upfront',200_000,'calculated'],['contingent',180_000,'calculated']]);
  assert.deepEqual(detail.activity.map(r=>r.status),['requested','in-progress','awarded']);
  assert.equal((await call(ownerReq(suffix,cookie,award),env)).status,200);
  assert.equal((await call(ownerReq(suffix,cookie,{...award,awardedValueCents:18_000_001}),env)).status,409);
  const customerView=(await (await call(request(suffix,key),env)).json()).project;
  assert.equal(customerView.status,'awarded');assert.equal(customerView.awardedValueCents,18_000_000);
  assert.ok(!Object.hasOwn(customerView,'activity')&&!Object.hasOwn(customerView,'verificationReference'));
  env.DB.local.close();
});
test('no-award and withdrawal atomically zero only the applicable calculations',async()=>{
  const env=makeEnv(), key=await customer(env,'Demo Contractor'), cookie=await ownerCookie(env);
  const one=(await (await call(post('',key,valid()),env)).json()).project.id;
  assert.equal((await call(ownerReq('/'+one,cookie,{status:'in-progress',verified:true,verificationReference:'Reviewed request'}),env)).status,200);
  const reject=await call(ownerReq('/'+one,cookie,{status:'not-awarded',verified:true,verificationReference:'Owner reviewed public bid results'}),env);
  assert.equal(reject.status,200);
  assert.deepEqual((await reject.json()).project.feeRecords.map(r=>[r.kind,r.amountCents,r.state]),
    [['upfront',200_000,'calculated'],['contingent',0,'not-applicable']]);
  const two=(await (await call(post('',key,valid()),env)).json()).project.id;
  const withdraw=await call(post('/'+two+'/withdraw',key),env);
  assert.deepEqual((await withdraw.json()).project.feeRecords.map(r=>[r.kind,r.amountCents,r.state]),
    [['upfront',0,'not-applicable'],['contingent',0,'not-applicable']]);
  env.DB.local.close();
});

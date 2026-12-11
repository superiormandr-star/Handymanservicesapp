import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {getDotEstimateFeedbackSummary} from '../cloudflare/dot-estimate-feedback.mjs';
import worker from '../cloudflare/worker.mjs';

const origin='https://fixture.invalid',prefix='/api/dot/estimate-feedback/';
const sha=async s=>Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))).toString('hex');
const uuid=()=>crypto.randomUUID();
async function fixtures(t){
 const sqlite=new DatabaseSync(':memory:');t.after(()=>sqlite.close());
 for(const n of ['schema','membership-schema','owner-session-schema','dot-contractor','dot-estimate-feedback','dot-division-estimate-feedback'])
   sqlite.exec(readFileSync(new URL('../cloudflare/'+n+'.sql',import.meta.url),'utf8'));
 const now=new Date().toISOString(),second=Math.floor(Date.now()/1000),ownerToken='fixture-owner-token-only'.repeat(3),ownerSession='c0'.repeat(32);
 sqlite.prepare('INSERT INTO spc2_owner_sessions(session_hash,owner_generation,expires_at) VALUES(?,?,?)')
   .run(await sha(ownerSession),await sha('spc2-session-generation:'+ownerToken),second+1800);
 const DB={prepare(sql){return{bind(...params){const stmt=sqlite.prepare(sql);return{
    first:async()=>stmt.get(...params),all:async()=>({results:stmt.all(...params)}),run:async()=>({meta:stmt.run(...params)})};}};}};
 const env={DB,OPPORTUNITY_OWNER_TOKEN:ownerToken,DOT_ESTIMATE_FEEDBACK:'1',DOT_DIVISION_ESTIMATE_FEEDBACK:'1',DOT_CONTRACTOR_APPROVED_TERMS:'1'};
 const owner={cookie:'__Host-spc2_owner='+ownerSession,'x-spc2-session':'1'};
 const job=async(industry)=>{
  const id=uuid(),key=uuid().replaceAll('-','').repeat(2);
  sqlite.prepare('INSERT INTO spc2_jobs(id,industry,title,description,city,customer_private,customer_key_hash,bid_limit,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
    .run(id,industry,'Private street address','Fixture service','Fontana',JSON.stringify({address:'123 Hidden Street',email:'private@example.test'}),await sha(key),3,'open',now,now);
  return {id,headers:{'x-customer-key':key}};
 };
 const pro=async(industry)=>{
  const id=uuid(),key=uuid().replaceAll('-','').repeat(2);
  sqlite.prepare('INSERT INTO spc2_applications(id,business,email,city,industry,tier,services_json,coverage_mode,coverage_json,access_hash) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(id,'Sample private name','owner@example.test','Fontana',industry,'essential','[]','cities','[]',await sha(key));
  return {id,headers:{'x-pro-token':key}};
 };
 const bid=(job,pro,status='verified',evidence=now)=>{
  const id=uuid();
  sqlite.prepare('INSERT INTO spc2_bids VALUES(?,?,?,?,?,?)').run(id,job.id,pro.id,status,now,evidence);
  return id;
 };
 const select=(job,id)=>{
  sqlite.prepare("UPDATE spc2_bids SET status='selected' WHERE id=?").run(id);
  sqlite.prepare("UPDATE spc2_jobs SET status='selected' WHERE id=?").run(job.id);
 };
 async function call(path,headers={},body,status=200){
   const res=await worker.fetch(new Request(origin+prefix+path,{headers:{...headers,...(body?{origin,'Content-Type':'application/json'}:{})},method:body?'POST':'GET',body:body?JSON.stringify(body):undefined}),env,{});
   assert.ok(res.headers.get('cache-control').includes('no-store'));
   const json=await res.json();
   assert.equal(res.status,status,JSON.stringify(json));
   assert.doesNotMatch(JSON.stringify(json),/Hidden Street|Private street address|owner@example\.test|private@example\.test/i);
   return json;
 }
 return {sqlite,env,owner,job,pro,bid,select,call,second};
}
const comment=(body,kind='comment')=>({kind,body,requestId:uuid()});
test('actual Worker routes only verified Site A and Automotive estimates to authenticated parties',async t=>{
 const s=await fixtures(t);
 const home=await s.job('construction'),car=await s.job('automotive'),contractorJob=await s.job('construction');
 const a=await s.pro('construction'),b=await s.pro('construction'),auto=await s.pro('automotive');
 s.sqlite.prepare('INSERT INTO dot_contractor_board_jobs VALUES(?,?,?,?,?,?,?,?)').run(contractorJob.id,'contractor-contractor1','Fixture','Fontana','Example','B',100000,s.second);
 const houseBid=s.bid(home,a),houseOther=s.bid(home,b,'pending'),carBid=s.bid(car,auto),cross=s.bid(car,a),wrongBoard=s.bid(contractorJob,a);
 assert.deepEqual((await s.call('division/professional',a.headers)).estimates.map(x=>x.id),[houseBid]);
 assert.deepEqual((await s.call('division/professional',auto.headers)).estimates.map(x=>x.id),[carBid]);
 assert.deepEqual((await s.call('division/customer/'+home.id,home.headers)).estimates.map(x=>x.id),[houseBid]);
 assert.equal((await s.call('division/customer/'+car.id,car.headers)).estimates[0].division,'automotive');
 assert.deepEqual((await s.call('division/customer/'+contractorJob.id,contractorJob.headers)).estimates,[]);
 await s.call('division/'+houseBid,b.headers,null,404);
 await s.call('division/'+houseOther,b.headers,null,404);
 await s.call('division/'+houseBid,car.headers,null,404);
 await s.call('division/'+wrongBoard,a.headers,null,404);
 await s.call('division/'+cross,a.headers,null,404);
 await s.call('division/'+houseBid,{...home.headers,...a.headers},null,404);
 s.sqlite.prepare('UPDATE spc2_bids SET verified_at=NULL WHERE id=?').run(carBid);
 await s.call('division/'+carBid,auto.headers,null,404);
});
test('three-way privacy, owner review and valid single selected estimate, in both divisions',async t=>{
 const s=await fixtures(t);
 for(const industry of ['construction','automotive']){
  const job=await s.job(industry),a=await s.pro(industry),b=await s.pro(industry);
  const first=s.bid(job,a),other=s.bid(job,b),path='division/'+first;
  await s.call(path,job.headers,comment('I would like detail on the listed scope.'),201);
  await s.call(path,job.headers,{kind:'clarification',code:'timing',requestId:uuid()},201);
  const complaint=(await s.call(path,a.headers,comment('The customer raised a private service concern.','complaint'),201)).entry;
  assert.deepEqual((await s.call(path,a.headers)).entries.map(x=>x.kind).sort(),['clarification','complaint']);
  await s.call(path,b.headers,null,404);
  s.select(job,first);
  assert.equal((await s.call(path,a.headers)).entries.length,3);
  assert.ok(!(await s.call(path,job.headers)).entries.some(x=>x.kind==='complaint'));
  s.select(job,other);
  assert.equal((await s.call(path,a.headers)).selected,false);
  assert.ok(!(await s.call(path,a.headers)).entries.some(x=>x.kind==='comment'));
  await s.call('owner',a.headers,null,401);
  const ownerRows=(await s.call('owner',s.owner)).complaints;
  assert.equal(ownerRows.find(x=>x.id===complaint.id).division,industry==='automotive'?'automotive':'site-a');
  await s.call('owner/'+complaint.id,s.owner,{state:'reviewed'});
  await s.call('owner/'+complaint.id,s.owner,{state:'resolved'});
 }
 assert.deepEqual(await getDotEstimateFeedbackSummary(s.env),{open:0,reviewed:0,resolved:2});
 s.env.DOT_DIVISION_ESTIMATE_FEEDBACK='0';
 await s.call('division/professional',{},null,404);
 assert.deepEqual(await getDotEstimateFeedbackSummary(s.env),{open:0,reviewed:0,resolved:0});
});

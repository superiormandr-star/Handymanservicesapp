import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import worker from '../cloudflare/worker.mjs';
const origin='https://fixture.invalid',originPath='/api/dot/division-estimates/';
const sha=async v=>Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))).toString('hex');
const id=()=>crypto.randomUUID();
const secret=()=>id().replaceAll('-','').repeat(2);
const ts=()=>new Date().toISOString();
async function setup(t){
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 for(const name of ['schema','membership-schema','owner-session-schema','dot-customer','dot-customer-entitlements','dot-contractor','dot-job-screening','dot-membership-center','spc2-billing-bindings','subscriber-payment-estimate-schema','dot-division-selection'])
   db.exec(readFileSync(new URL('../cloudflare/'+name+'.sql',import.meta.url),'utf8'));
 const ownerToken='synthetic-only'.repeat(5),cookie=secret(),owner={cookie:'__Host-spc2_owner='+cookie,'x-spc2-session':'1'};
 db.prepare('INSERT INTO spc2_owner_sessions(session_hash,owner_generation,expires_at) VALUES(?,?,?)').run(await sha(cookie),await sha('spc2-session-generation:'+ownerToken),Math.floor(Date.now()/1000)+1000);
 const env={DOT_DIVISION_SELECTION:'1',DOT_JOB_SCREENING:'1',DOT_MANAGER_DUTIES:'1',SPC2_BILLING_LIFECYCLE:'1',OPPORTUNITY_OWNER_TOKEN:ownerToken,
 DB:{prepare(sql){return{bind(...values){const s=db.prepare(sql);return{first:async()=>s.get(...values),all:async()=>({results:s.all(...values)}),run:async()=>({meta:s.run(...values)})};}};}}};
 const address='17 Fixture Street';
 async function call(path,h={},body,status=200){
  const res=await worker.fetch(new Request(origin+originPath+path,{headers:{...h,...(body?{origin,'Content-Type':'application/json'}:{})},method:body?'POST':'GET',body:body?JSON.stringify(body):undefined}),env,{});
  const out=await res.json();
  assert.equal(res.status,status,JSON.stringify(out));
  assert.equal(res.headers.get('cache-control'),'private, no-store');
  if(!path.endsWith('/contact')||status!==200)assert.ok(!JSON.stringify(out).includes(address));
  return out;
 }
 async function job(industry,cap=3,projectCents=45000){
  const jobId=id(),raw=secret(),account=id(),assessment={decision:'free',laborCents:17500,projectCents,complexity:'basic',materialsSource:'customer'};
  db.prepare('INSERT INTO spc2_customer_accounts(id,name,key_hash,created_at) VALUES(?,?,?,?)').run(account,'Fixture',await sha(secret()),ts());
  db.prepare('INSERT INTO spc2_jobs(id,industry,title,description,city,customer_private,customer_key_hash,bid_limit,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
    .run(jobId,industry,'Fixture only','Fixture scope','Fontana',JSON.stringify({address,phone:'5555550100',name:'Fixture',metadata:'do not expose'}),await sha(raw),cap,'pending_screening',ts(),ts());
  db.prepare('INSERT INTO dot_job_screening(job_id,account_id,state,declared_json,assessment_json,updated_at,last_actor,last_action) VALUES(?,?,?,?,?,?,?,?)')
    .run(jobId,account,'reviewed','{}',JSON.stringify(assessment),ts(),'manager','assess');
  db.prepare("UPDATE dot_job_screening SET version=2,state='published',last_actor='owner',last_action='publish' WHERE job_id=?").run(jobId);
  return {id:jobId,headers:{'x-customer-key':raw},path:'jobs/'+jobId};
 }
 async function pro(industry,tier='professional',paidThrough=Date.now()+3_600_000){
  const profile=id(),raw=secret(),membership=id(),pkg=industry+'-'+tier;
  db.prepare('INSERT INTO spc2_applications(id,business,email,city,industry,tier,services_json,coverage_mode,coverage_json,access_hash,status,payment_status) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(profile,'Fixture shop',profile+'@example.test','Fontana',industry,tier,'[]','cities','[]',await sha(raw),'active','confirmed');
  db.prepare('INSERT INTO spc2_subscribers(id,email,role,industry) VALUES(?,?,?,?)').run(profile,profile+'@example.test','professional',industry);
  db.prepare('INSERT INTO spc2_billing_bindings VALUES(?,?,?,?,?,?)').run(profile,membership,'professional',profile,pkg,Date.now());
  db.prepare('INSERT INTO dot_member_subscriptions(id,subject_role,subject_id,package_key,package_label,monthly_cents,status,paid_through_at,verified_at,credit_mode) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(membership,'professional',profile,pkg,'Synthetic test record',1,'active',Math.floor(paidThrough/1000),Math.floor(Date.now()/1000),'unknown');
  return {id:profile,headers:{'x-pro-token':raw}};
 }
 function offer(job,pro,industry,scope='Replace hardware and confirm fit.',amount=40000){
  const bidId=id();
  db.prepare('INSERT INTO spc2_bids VALUES(?,?,?,?,?,?)').run(bidId,job.id,pro.id,'verified',ts(),ts());
  if(scope!==null)db.prepare('INSERT INTO spc2_estimate_records(id,job_id,professional_id,industry,description,amount_cents,estimate_status) VALUES(?,?,?,?,?,?,?)')
    .run(bidId,job.id,pro.id,industry,scope,amount,'verified');
  return bidId;
 }
 return {env,db,owner,address,job,pro,offer,call};
}
const choose=bidId=>({bidId,confirmContactRelease:true});

test('actual Worker route isolates divisions, requires verified current professional tier and releases only selected contact',async t=>{
 const s=await setup(t);
 for(const industry of ['construction','automotive']){
  const j=await s.job(industry),other=await s.job(industry);
  const pro=await s.pro(industry),second=await s.pro(industry,'elite'),essential=await s.pro(industry,'essential');
  const one=s.offer(j,pro,industry),two=s.offer(j,second,industry),blocked=s.offer(j,essential,industry);
  const route=await s.call('owner/'+j.id,s.owner,{},201);
  assert.equal(route.division,industry==='construction'?'site-a':'automotive');
  await s.call(j.path,other.headers,null,404);
  await s.call('professional/'+one+'/contact',pro.headers,null,404);
  const view=await s.call(j.path,j.headers);
  assert.deepEqual(view.estimates.map(x=>x.id).sort(),[one,two].sort());
  await s.call(j.path+'/select',j.headers,{bidId:one,confirmContactRelease:false},400);
  await s.call(j.path+'/select',j.headers,choose(blocked),409);
  assert.equal((await s.call(j.path+'/select',j.headers,choose(one))).selected,true);
  assert.equal((await s.call(j.path+'/select',j.headers,choose(one))).selected,true);
  await s.call(j.path+'/select',j.headers,choose(two),409);
  await s.call('professional/'+one+'/contact',second.headers,null,404);
  await s.call('professional/'+two+'/contact',second.headers,null,404);
  const privateView=await s.call('professional/'+one+'/contact',pro.headers);
  assert.equal(privateView.contact.address,s.address);
  assert.equal(privateView.contact.metadata,undefined);
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM spc2_bids WHERE job_id=? AND status=?').get(j.id,'selected').n,1);
 }
});
test('requires matching complete sanitized verified records, supported track and one explicit fourth grant',async t=>{
 const s=await setup(t),j=await s.job('construction'),large=await s.job('construction',3,65000);
 await s.call('owner/'+large.id,s.owner,{},409);
 await s.call('owner/'+j.id,{}, {},401);
 await s.call('owner/'+j.id,s.owner,{},201);
 await s.call(j.path+'/fourth',j.headers,{approveFourth:true},409);
 await s.call(j.path+'/fourth',j.headers,{approveFourth:false},400);
 const p1=await s.pro('construction'),p2=await s.pro('construction'),p3=await s.pro('construction');
 const one=s.offer(j,p1,'construction'),two=s.offer(j,p2,'construction'),three=s.offer(j,p3,'construction');
 assert.equal((await s.call(j.path,j.headers)).canAuthorizeFourth,true);
 await s.call(j.path+'/fourth',j.headers,{approveFourth:true});
 await s.call(j.path+'/fourth',j.headers,{approveFourth:true},409);
 const fourth=s.offer(j,await s.pro('construction'),'construction',null);
 await s.call(j.path+'/select',j.headers,choose(fourth),409);
 const extra=await s.pro('construction');
 assert.throws(()=>s.offer(j,extra,'construction'),/No verified estimate slot/);
 assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM dot_division_selections').get().n,0);
 assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM dot_division_fourth_estimates').get().n,1);
 s.db.prepare("UPDATE spc2_estimate_records SET description=? WHERE id=?").run('Call 909-555-0125 for details.',two);
 await s.call(j.path+'/select',j.headers,choose(two),409);
 const view=await s.call(j.path,j.headers);
 assert.deepEqual(view.estimates.map(x=>x.id).sort(),[one,three].sort());
 s.env.DOT_DIVISION_SELECTION='0';
 await s.call(j.path,j.headers,null,503);
});
test('expired billing and a different-division professional cannot authorize selection',async t=>{
 const s=await setup(t),j=await s.job('automotive'),old=await s.pro('automotive','elite',Date.now()-1),cross=await s.pro('construction');
 await s.call('owner/'+j.id,s.owner,{},201);
 const expired=s.offer(j,old,'automotive'),wrong=s.offer(j,cross,'automotive');
 assert.deepEqual((await s.call(j.path,j.headers)).estimates,[]);
 await s.call(j.path+'/select',j.headers,choose(expired),409);
 await s.call(j.path+'/select',j.headers,choose(wrong),409);
});

test('competing simultaneous customer selections cannot produce two winners',async t=>{
 const s=await setup(t),j=await s.job('automotive');
 const one=s.offer(j,await s.pro('automotive'),'automotive'),two=s.offer(j,await s.pro('automotive'),'automotive');
 await s.call('owner/'+j.id,s.owner,{},201);
 const send=bidId=>worker.fetch(new Request(origin+originPath+j.path+'/select',{method:'POST',
  headers:{...j.headers,origin,'Content-Type':'application/json'},body:JSON.stringify(choose(bidId))}),s.env,{});
 const results=await Promise.all([send(one),send(two)]);
 assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
 assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM dot_division_selections').get().n,1);
 assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM spc2_bids WHERE status='selected'").get().n,1);
});

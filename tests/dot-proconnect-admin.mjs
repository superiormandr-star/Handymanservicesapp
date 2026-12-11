import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import worker from '../cloudflare/worker.mjs';

const base='https://portal.example', internal='https://proconnect-admin.internal', api='/api/proconnect-admin';
const token='fake-local-ops-token-only'.repeat(2), session='af'.repeat(32), secret='e2'.repeat(32);
const owner={'cookie':'__Host-spc2_owner='+session,'x-spc2-session':'1'};
const sha=s=>createHash('sha256').update(s).digest('hex');
const candidate=(laborCents=20000, materialsSource='customer')=>({laborCents,projectCents:laborCents,complexity:'basic',materialsSource,
 evidence:{scope:'clear',measurements:'sufficient',photos:'not_needed'}});
const entry=over=>({title:'Exterior Step Repair',description:'Swap two small walkway treads at the front entry using existing fasteners.',industry:'construction',
 name:'Fixture User',email:'private@example.test',city:'Fontana',bidLimit:2,consent:true,rulesAccepted:true,
 laborCents:20000,jobComplexity:'basic',materialsSource:'customer',measurements:'Two 3 foot treads',...over});
function fixture(t){
 const conn=new DatabaseSync(':memory:');t.after(()=>conn.close());
 for(const name of ['schema','owner-session-schema','membership-schema','dot-customer','dot-customer-entitlements','dot-contractor','dot-job-screening'])
  conn.exec(readFileSync(new URL('../cloudflare/'+name+'.sql',import.meta.url),'utf8'));
 conn.exec('CREATE TABLE spc2_job_attachments (id TEXT PRIMARY KEY,job_id TEXT,file_name TEXT,content_type TEXT,bytes_base64 TEXT,created_at TEXT)');
 const now=Math.floor(Date.now()/1000);
 conn.prepare('INSERT INTO spc2_owner_sessions VALUES(?,?,?)').run(sha(session),sha('spc2-session-generation:'+token),now+7200);
 const DB={
  prepare(sql){return{bind(...params){const stmt=conn.prepare(sql);return{
    first:async()=>stmt.get(...params),all:async()=>({results:stmt.all(...params)}),run:async()=>({meta:stmt.run(...params)})
  };}};},
  async batch(stmts){conn.exec('BEGIN');try{const out=[];for(const s of stmts)out.push(await s.run());conn.exec('COMMIT');return out;}
   catch(e){conn.exec('ROLLBACK');throw e;}}
 };
 const env={DB,OPPORTUNITY_OWNER_TOKEN:token,DOT_JOB_SCREENING:'1',DOT_MANAGER_ADMIN_SECRET:secret,DOT_CUSTOMER_JOB_KEY_SECRET:'c7'.repeat(32),DOT_CONTRACTOR_APPROVED_TERMS:'1'};
 async function call(path,{headers={},body,status=200,host=base,ctx,origin=host}={}){
  const r=await worker.fetch(new Request(host+path,{method:body?'POST':'GET',headers:{...headers,...(body?{origin,'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined}),env,ctx);
  return {status:r.status,json:async()=>{const b=await r.json();assert.equal(r.status,status,path+' '+JSON.stringify(b));return b;}};
 }
 async function customer(){const data=await(await call('/api/customer/account',{status:201,body:{name:'Fixture user'}})).json();return {'x-customer-account':data.key};}
 async function post(headers,data=entry(),ctx){return (await call('/api/jobs',{headers,body:data,status:201,ctx})).json();}
 const state=id=>conn.prepare('SELECT state,version FROM dot_job_screening WHERE job_id=?').get(id);
 const ordered=id=>conn.prepare('SELECT actor,action,state,version FROM dot_job_screening_audit WHERE job_id=? ORDER BY version').all(id);
 function enableAI(fn){env.DOT_SCREENING_AI_ENABLED='1';env.AI={run:fn};}
 return {env,conn,call,customer,post,state,ordered,enableAI};
}
const screen=(f,id,path,version,fields={})=>f.call(api+'/jobs/'+id+'/'+path,{headers:owner,body:{version,...fields}});
test('actual Worker signup, private queue, AI evaluation, owner-only publish, and no routing bypass',async t=>{
 const f=fixture(t),headers=await f.customer();
 const {jobId,customerKey,status}=await f.post(headers,entry({assessment:candidate(10)}));
 assert.equal(status,'pending_screening');
 assert.equal(f.conn.prepare('SELECT status FROM spc2_jobs WHERE id=?').get(jobId).status,'pending_screening');
 await(await f.call(api+'/jobs',{status:401})).json();
 await(await f.call('/api/job-screening/'+jobId,{headers:await f.customer(),status:404})).json();
 await(await f.call('/api/dot/contractor/owner/route',{headers:owner,status:409,body:{jobId,tier:'contractor-contractor1',title:'Steps',city:'Fontana',scope:'Replace two steps in front.',projectValueCents:30000,licenseScope:'B',privacyReviewed:true}})).json();
 await(await f.call(api+'/jobs/'+jobId+'/publish',{headers:owner,status:409,body:{version:1}})).json();
 let called=0;
 f.enableAI(async(_,input)=>{called++;assert.doesNotMatch(JSON.stringify(input),/private@example.test|Fixture User|c7c7c7/);return {response:JSON.stringify(candidate())};});
 const assessed=await(await screen(f,jobId,'assess',1)).json();
 assert.equal(called,1);assert.equal(assessed.job.assessment.decision,'free');
 await(await f.call(api+'/jobs/'+jobId+'/publish',{headers:owner,status:401,origin:'https://evil.example',body:{version:2}})).json();
 const delegated={authorization:'Bearer '+secret};
 await(await f.call(api+'/overview',{headers:delegated,status:401})).json();
 await(await f.call(api+'/overview',{host:internal,headers:delegated})).json();
 await(await f.call(api+'/jobs/'+jobId+'/publish',{host:internal,headers:delegated,status:403,body:{version:2}})).json();
 await(await screen(f,jobId,'publish',2)).json();
 assert.equal((await(await f.call('/api/jobs/'+jobId,{headers:{'x-customer-key':customerKey}})).json()).status,'open');
 assert.deepEqual(f.ordered(jobId).map(e=>[e.action,e.version]),[['submit',1],['assess',2],['publish',3]]);
});
test('paid threshold at $200.01 cannot publish without the verified shared entitlement',async t=>{
 const f=fixture(t), h=await f.customer();
 const {jobId}=await f.post(h,entry({laborCents:20001,industry:'automotive'}));
 f.enableAI(async()=>({response:candidate(20001)}));
 assert.equal((await(await screen(f,jobId,'assess',1)).json()).job.assessment.decision,'paid');
 await(await f.call(api+'/jobs/'+jobId+'/publish',{headers:owner,status:409,body:{version:2}})).json();
 assert.equal(f.state(jobId).state,'membership_required');
 const account=f.conn.prepare('SELECT id FROM spc2_customer_accounts').get().id;
 const now=Math.floor(Date.now()/1000);
 f.conn.prepare("INSERT INTO dot_customer_entitlements VALUES(?,?,?,?,'active')").run('verified-fixture',account,now-60,now+3600);
 await(await screen(f,jobId,'publish',3)).json();
 assert.equal(f.state(jobId).state,'published');
});
test('authorized photo review, uncertainty, clarification, and unavailable AI safely hold the job',async t=>{
 const f=fixture(t), h=await f.customer(), file={name:'step.png',bytes:btoa('\x89PNG\r\n\x1a\nfixture-image')};
 await(await f.call('/api/jobs',{headers:h,status:422,body:entry({attachments:[file]})})).json();
 let seen=0, waits=[];
 f.enableAI(async(model,input)=>{
  if(model.includes('moondream')){assert.match(input.image,/^data:image\/png;base64,/);seen++;return {answer:'Two visible treads; dimensions are customer-provided.'};}
  return {response:{...candidate(),evidence:{scope:'clear',measurements:'sufficient',photos:'consistent'}}};
 });
 const first=await f.post(h,entry({attachments:[file],screeningPhotoConsent:true,measurements:''}),{waitUntil(p){waits.push(p);}});
 await Promise.all(waits);
 assert.equal(seen,1);
 assert.equal(f.state(first.jobId).state,'needs_info');
 await(await f.call('/api/job-screening/'+first.jobId,{headers:await f.customer(),status:404})).json();
 await(await screen(f,first.jobId,'request-info',2,{note:'Confirm the width and length of each tread.'})).json();
 const c='/api/job-screening/'+first.jobId;
 assert.match((await(await f.call(c,{headers:h})).json()).job.ownerQuestion,/width/);
 await(await f.call(c,{headers:h,body:{version:3,clarification:'Both are standard and attach to the existing right side supports.',measurements:'Two treads, three feet long each'}})).json();
 await(await screen(f,first.jobId,'assess',4)).json();
 assert.equal(f.state(first.jobId).state,'reviewed');
 f.enableAI(async()=>{throw Error('quota');});
 const {jobId}=await f.post(h,entry({title:'Side gate hardware'}));
 const second=await(await screen(f,jobId,'assess',1)).json();
 assert.equal(second.job.state,'screening_failed');
 assert.equal(second.job.assessment.decision,'hold');
});

test('routine AI posts a consenting paid Site B job to one matching board and keeps contacts private',async t=>{
 const f=fixture(t);
 f.conn.exec(readFileSync(new URL('../cloudflare/dot-site-b-routine-routing.sql',import.meta.url),'utf8'));
 f.env.DOT_SITE_B_ROUTINE_AI='1';
 const h=await f.customer(),now=Math.floor(Date.now()/1000),customer=f.conn.prepare('SELECT id FROM spc2_customer_accounts').get();
 f.conn.prepare("INSERT INTO dot_customer_entitlements VALUES(?,?,?,?,'active')").run('verified-pilot-fixture',customer.id,now-60,now+3600);
 let requests=0;
 f.env.AI={run:async(_model,input)=>{
  requests++;assert.doesNotMatch(JSON.stringify(input),/private@example.test|Fixture User/);
  return {response:{...candidate(2600000,'professional'),projectCents:3200000,complexity:'complex',
   routine:{estimateFormat:'standard',lowerCents:2800000,upperCents:3600000,trade:'concrete',quantity:4000,unit:'square-feet'}}};
 }};
 const waiting=[];
 const job=await f.post(h,entry({title:'Replace concrete driveway',description:'Remove broken concrete driveway and replace it with a complete new 4000 square foot surface.',laborCents:2600000,jobComplexity:'complex',materialsSource:'professional',routineBoardConsent:true,measurements:'4000 square feet'}),{waitUntil(p){waiting.push(p);}});
 assert.equal(job.status,'pending_screening');await Promise.all(waiting);
 assert.equal(requests,1);
 assert.equal(f.state(job.jobId).state,'published');
 assert.equal(f.conn.prepare('SELECT status FROM spc2_jobs WHERE id=?').get(job.jobId).status,'open');
 const board=f.conn.prepare('SELECT tier,public_title,public_scope,value_cents FROM dot_contractor_board_jobs WHERE job_id=?').get(job.jobId);
 assert.equal(board.tier,'contractor-contractor1');
 assert.equal(board.value_cents,3200000);
 assert.equal(board.public_title,'Concrete project');
 assert.doesNotMatch(JSON.stringify(board),/private@example.test|Fixture User|broken concrete driveway/);
 assert.deepEqual(f.ordered(job.jobId).map(e=>[e.actor,e.action]),[['customer','submit'],['manager','assess'],['manager','auto_route']]);
 const blocked=await f.customer(), stuck=[];
 const unpaid=await f.post(blocked,entry({laborCents:2600000,jobComplexity:'complex',materialsSource:'professional',routineBoardConsent:true}),{waitUntil(p){stuck.push(p);}});
 await Promise.all(stuck);
 assert.equal(f.state(unpaid.jobId).state,'membership_required');
 assert.equal(f.conn.prepare('SELECT COUNT(*) AS n FROM dot_contractor_board_jobs').get().n,1);
 const unpaidOwner=f.conn.prepare('SELECT account_id FROM dot_job_screening WHERE job_id=?').get(unpaid.jobId).account_id;
 f.conn.prepare("INSERT INTO dot_customer_entitlements VALUES(?,?,?,?,'active')").run('verified-resume-fixture',unpaidOwner,now-60,now+3600);
 const resumed=[];
 const {resumePaidSiteBRoutineJobs}=await import('../cloudflare/dot-job-screening.mjs');
 resumed.push(resumePaidSiteBRoutineJobs(f.env),resumePaidSiteBRoutineJobs(f.env));
 await Promise.all(resumed);
 assert.equal(f.state(unpaid.jobId).state,'published');
 assert.equal(requests,2,'no second model request after verified billing');
 assert.equal(f.conn.prepare('SELECT COUNT(*) AS n FROM dot_contractor_board_jobs').get().n,2);
});

test('uncertain or unconsented jobs stay private and daily intake exhaustion does not invoke the model',async t=>{
 const f=fixture(t);
 f.conn.exec(readFileSync(new URL('../cloudflare/dot-site-b-routine-routing.sql',import.meta.url),'utf8'));
 f.env.DOT_SITE_B_ROUTINE_AI='1';
 const h=await f.customer(), queue=[];
 let calls=0;
 f.env.AI={run:async()=>{calls++;return{response:{...candidate(2600000,'professional'),projectCents:3200000,complexity:'complex',
  routine:{estimateFormat:'standard',lowerCents:2800000,upperCents:4100000,trade:'concrete',quantity:4000,unit:'square-feet'}}};}};
 const data=entry({laborCents:2600000,jobComplexity:'complex',materialsSource:'professional'});
 const ctx={waitUntil(p){queue.push(p);}};
 const a=await f.post(h,data,ctx);assert.equal(queue.length,0);assert.equal(f.state(a.jobId).state,'pending');
 const b=await f.post(h,{...data,title:'Concrete shop slab',description:'Form and pour a new concrete slab in the shop work area.',routineBoardConsent:true},ctx);
 await Promise.all(queue);assert.equal(calls,1);assert.equal(f.state(b.jobId).state,'reviewed');
 assert.equal(f.conn.prepare('SELECT COUNT(*) AS n FROM dot_contractor_board_jobs').get().n,0);
 f.conn.prepare("UPDATE dot_site_b_routine_budget SET n=12").run();
 const c=await f.post(h,{...data,title:'New driveway section',description:'Remove and replace the driveway approach damaged by the work.',routineBoardConsent:true},ctx);
 await Promise.all(queue);assert.equal(calls,1);assert.equal(f.state(c.jobId).state,'pending');
});

test('rules-only concrete measures without calling AI and missing rates leave the job private',async t=>{
 const f=fixture(t),h=await f.customer(),waiting=[];
 f.env.DOT_JOB_RATE_RULES='1';
 let modelCalls=0;
 f.env.AI={run:async()=>{modelCalls++;throw Error('No AI allowed');}};
 const job=await f.post(h,entry({concreteSimpleSlab:true,slabLength:'40',slabWidth:'30',slabThickness:'4',slabDemo:'no'}),{waitUntil(p){waiting.push(p);}});
 await Promise.all(waiting);
 assert.equal(modelCalls,0);assert.equal(f.state(job.jobId).state,'screening_failed');
 const view=await(await f.call('/api/job-screening/'+job.jobId,{headers:h})).json();
 assert.deepEqual(view.job.quantity,{kind:'concrete',squareFeet:1200,cubicYards:14.81});
 assert.equal(f.conn.prepare('SELECT COUNT(*) n FROM dot_contractor_board_jobs').get().n,0);
});

test('approved concrete rates can route a straightforward paid slab to its exact board without AI',async t=>{
 const f=fixture(t),h=await f.customer(),waiting=[],customer=f.conn.prepare('SELECT id FROM spc2_customer_accounts').get();
 f.conn.exec(readFileSync(new URL('../cloudflare/dot-site-b-routine-routing.sql',import.meta.url),'utf8'));
 f.env.DOT_JOB_RATE_RULES='1';
 f.env.DOT_CONCRETE_RATES=JSON.stringify({version:'fixture-only',validThrough:'2099-12-31',laborCentsPerSqFt:[600,700],materialCentsPerYd3:[18000,21000]});
 const now=Math.floor(Date.now()/1000);
 f.conn.prepare("INSERT INTO dot_customer_entitlements VALUES(?,?,?,?,'active')").run('verified-concrete-fixture',customer.id,now-60,now+3600);
 let modelCalls=0;f.env.AI={run:async()=>{modelCalls++;throw Error('No AI allowed');}};
 const job=await f.post(h,entry({title:'Concrete courtyard replacement',concreteSimpleSlab:true,slabLength:'50',slabWidth:'60',slabThickness:'4',slabDemo:'no',
 laborCents:null,jobComplexity:'complex',materialsSource:'professional',routineBoardConsent:true}),{waitUntil(p){waiting.push(p);}});
 await Promise.all(waiting);
 assert.equal(modelCalls,0);assert.equal(f.state(job.jobId).state,'published');
 assert.equal(f.conn.prepare("SELECT tier FROM dot_contractor_board_jobs WHERE job_id=?").get(job.jobId).tier,'contractor-contractor1');
});

test('asphalt, remodel, and commercial calculator intakes keep unpriced work private with no model calls',async t=>{
 const f=fixture(t),h=await f.customer(),waiting=[];
 f.env.DOT_JOB_RATE_RULES='1';
 let modelCalls=0;f.env.AI={run:async()=>{modelCalls++;throw Error('No AI allowed');}};
 const ctx={waitUntil(p){waiting.push(p);}};
 for(const [data,quantity] of [
  [{asphaltSimple:true,asphaltLength:'40',asphaltWidth:'30',asphaltDepth:'4',asphaltRemoval:'no'},{kind:'asphalt',squareFeet:1200,cubicYards:14.81}],
  [{itemizedKind:'home-remodel',itemizedCode1:'drywall-patch',itemizedQuantity1:'100',itemizedCompleteScope:true},{kind:'home-remodel',lineCount:1}],
  [{itemizedKind:'commercial-building',itemizedCode1:'ceiling-tile-replace',itemizedQuantity1:'150',itemizedCompleteScope:true},{kind:'commercial-building',lineCount:1}],
 ]){
  const job=await f.post(h,entry(data),ctx);
  await Promise.all(waiting);assert.equal(f.state(job.jobId).state,'screening_failed');
  const view=await(await f.call('/api/job-screening/'+job.jobId,{headers:h})).json();
  assert.deepEqual(view.job.quantity,quantity);
 }
 assert.equal(modelCalls,0);
 assert.equal(f.conn.prepare('SELECT COUNT(*) n FROM dot_contractor_board_jobs').get().n,0);
});

test('The private Manager can calculate all four job types without calling a model',async t=>{
 const f=fixture(t);
 f.env.AI={run:async()=>{throw Error('No AI call should occur');}};
 const route='/api/manager/construction-calculator';
 assert.equal((await f.call(route,{status:401})).status,401);
 const catalog=await(await f.call(route,{headers:owner})).json();
 assert.ok(catalog.items['home-remodel']['flooring-install']);assert.ok(catalog.items['commercial-building']['ceiling-tile-replace']);
 for(const [data,q] of [
  [{kind:'concrete',slabLength:'40',slabWidth:'30',slabThickness:'4',slabDemo:'no'},{squareFeet:1200,cubicYards:14.81}],
  [{kind:'asphalt',asphaltLength:'40',asphaltWidth:'30',asphaltDepth:'4',asphaltRemoval:'no'},{squareFeet:1200,cubicYards:14.81}],
  [{kind:'home-remodel',itemizedCode1:'drywall-patch',itemizedQuantity1:'100'},{lineCount:1}],
  [{kind:'commercial-building',itemizedCode1:'ceiling-tile-replace',itemizedQuantity1:'150'},{lineCount:1}]
 ]){
  const out=await(await f.call(route,{headers:owner,body:{...data,materialsSource:'professional'}})).json();
  assert.deepEqual(out.quantities,q);assert.equal(out.state,'needs-review');
 }
 const chat=await(await f.call('/api/manager/chat',{headers:owner,body:{prompt:'How many tons of asphalt for 100 ft by 30 ft at 3 inches thick?'}})).json();
 assert.match(chat.reply,/27\.78 cubic yards/);assert.match(chat.reply,/density/);
});

test('owner handoff waits for verified payment, shows one Site B board, and shares contact only after customer selection',async t=>{
 const f=fixture(t), h=await f.customer(), now=Math.floor(Date.now()/1000);
 f.env.DOT_JOB_RATE_RULES='1';f.env.DOT_SITE_B_OPEN_ENROLLMENT='1';
 const job=await f.post(h,entry({title:'Private customer scope',description:'Replace the paving and concrete in the work area.'}));
 const endpoint=api+'/jobs/'+job.jobId+'/site-b-handoff';
 const input={version:1,laborCents:2500000,projectCents:6000000,complexity:'complex',materialsSource:'professional',
  estimateFormat:'semi-complex',title:'Paving and concrete',city:'Fontana',scope:'Replace paving and concrete in the work area.',privacyReviewed:true};
 assert.equal((await f.call(endpoint,{headers:h,body:input,status:401})).status,401);
 assert.equal((await f.call(endpoint,{headers:owner,body:{...input,scope:'Send a bid to private@example.test please.'},status:400})).status,400);
 const held=await(await f.call(endpoint,{headers:owner,body:input})).json();
 assert.equal(held.boardKey,'contractor-contractor2');assert.equal(held.job.state,'membership_required');
 assert.equal(f.conn.prepare('SELECT COUNT(*) n FROM dot_contractor_board_jobs').get().n,0);
 const acct=f.conn.prepare('SELECT account_id FROM dot_job_screening WHERE job_id=?').get(job.jobId).account_id;
 f.conn.prepare("INSERT INTO dot_customer_entitlements VALUES(?,?,?,?,'active')").run('handoff-verified-paid-fixture',acct,now-60,now+3600);
 const {resumePaidSiteBRoutineJobs}=await import('../cloudflare/dot-job-screening.mjs');
 await Promise.all([resumePaidSiteBRoutineJobs(f.env),resumePaidSiteBRoutineJobs(f.env)]);
 assert.equal(f.state(job.jobId).state,'published');
 assert.equal(f.conn.prepare('SELECT COUNT(*) n FROM dot_contractor_board_jobs').get().n,1);
 async function contractor(tier){
  const result=await(await f.call('/api/dot/contractor/apply',{body:{business:'Fixture Contractor',email:'pro@example.invalid'},status:201})).json();
  f.conn.prepare("INSERT INTO dot_contractor_entitlements VALUES(?,?,?,?,?,'active')").run(result.id,result.id,tier,now-60,now+3600);
  return {'x-contractor-key':result.accessKey};
 }
 const matching=await contractor('contractor-contractor2'),other=await contractor('contractor-contractor1');
 const board='/api/dot/contractor/board/';
 const visible=await(await f.call(board+'contractor-contractor2',{headers:matching})).json();
 assert.equal(visible.jobs.length,1);assert.doesNotMatch(JSON.stringify(visible),/private@example.test|Fixture User/);
 await(await f.call(board+'contractor-contractor2',{headers:other,status:403})).json();
 const contact='/api/dot/contractor/contact/'+job.jobId;
 await(await f.call(contact,{headers:matching,status:404})).json();
 const quotation=await(await f.call(board+'contractor-contractor2/'+job.jobId+'/estimates',{headers:matching,status:201,
  body:{scope:'Replace paving and concrete as specified.',materials:'Asphalt and concrete',signedBy:'Fixture Contractor',signatureConsent:true,totalCents:6000000}})).json();
 await(await f.call('/api/dot/contractor/customer/'+job.jobId+'/select',{headers:{'x-customer-key':job.customerKey},body:{estimateId:quotation.estimateId}})).json();
 assert.equal((await(await f.call(contact,{headers:matching})).json()).contact.email,'private@example.test');
 await(await f.call(contact,{headers:other,status:404})).json();
});

test('Site A uses exactly one matching board, caps eight attempts at seven, releases contact only to winner',async t=>{
 const f=fixture(t); f.env.DOT_SITE_A_BOARDS='1';
 for(const n of ['spc2-billing-bindings','dot-membership-center','dot-site-a-workflows'])f.conn.exec(readFileSync(new URL('../cloudflare/'+n+'.sql',import.meta.url),'utf8'));
 const h=await f.customer(),now=Math.floor(Date.now()/1000),lastJobs=[];
 const join=(tier,raw)=>{
  const account=crypto.randomUUID(),m=crypto.randomUUID(),p=crypto.randomUUID();
  f.conn.prepare("INSERT INTO spc2_applications(id,business,email,city,industry,tier,services_json,coverage_mode,coverage_json,access_hash,status,payment_status) VALUES(?,?,?,?,'construction',?,?,?, ?,?,'active','confirmed')")
   .run(account,'Fixture '+tier,'pro@example.invalid','Fontana',tier,'["Repair"]','cities','{}',sha(raw));
  f.conn.prepare("INSERT INTO spc2_billing_bindings(application_id,membership_id,subject_role,subject_id,package_key,created_at) VALUES(?,?,'professional',?,?,?)").run(account,m,account,'construction-'+tier,now);
  f.conn.prepare("INSERT INTO dot_member_subscriptions(id,subject_role,subject_id,package_key,package_label,monthly_cents,status,paid_through_at,verified_at,credit_mode) VALUES(?,'professional',?,?,?,?, 'active',?,?,'ledger')")
   .run(m,account,'construction-'+tier,tier,8000,now+3600,now);
  f.conn.prepare("INSERT INTO dot_member_credit_periods VALUES(?,?,?,?,?,?,?)").run(p,m,now-60,now+3600,now+3600,7,0);
  return {'x-membership-key':raw};
 };
 const pro=join('professional','a1'.repeat(32)),elite=join('elite','b2'.repeat(32)),essential=join('essential','c3'.repeat(32));
 for(let i=0;i<9;i++)lastJobs.push(await f.post(h,entry({title:'Fixture repair '+i})));
 const handoff=(job,price)=>f.call('/api/site-a/owner/handoff',{headers:owner,body:{jobId:job.jobId,version:1,handymanScope:true,privacyReviewed:true,
  laborCents:iLabor(price),projectCents:price,complexity:price>50000?'complex':'basic',materialsSource:'customer',
  title:'Handyman repair',city:'Fontana',scope:'Replace and reset trim in marked rooms.'}});
 function iLabor(price){return Math.min(price,20000);}
 const eliteRoute=await(await handoff(lastJobs[8],1200000)).json();
 assert.equal(eliteRoute.boardKey,'construction-elite');
 assert.equal(eliteRoute.job.state,'membership_required');
 const a=f.conn.prepare("SELECT account_id FROM dot_job_screening WHERE job_id=?").get(lastJobs[8].jobId).account_id;
 f.conn.prepare("INSERT INTO dot_customer_entitlements VALUES(?,?,?,?,'active')").run('site-a-paid-fixture',a,now-60,now+3600);
 const {resumeSiteAJobs}=await import('../cloudflare/dot-site-a-workflows.mjs');await resumeSiteAJobs(f.env);
 assert.equal(f.state(lastJobs[8].jobId).state,'published');
 for(const job of lastJobs.slice(0,8))assert.equal((await(await handoff(job,20000)).json()).boardKey,'construction-professional');
 const board='/api/site-a/board';
 const pboard=await(await f.call(board,{headers:pro})).json(), eboard=await(await f.call(board,{headers:elite})).json();
 assert.deepEqual(pboard.jobs.map(x=>x.id).sort(),lastJobs.slice(0,8).map(x=>x.jobId).sort());
 assert.deepEqual(eboard.jobs.map(x=>x.id),[lastJobs[8].jobId]);
 assert.equal(pboard.remaining,7);assert.doesNotMatch(JSON.stringify(pboard),/private@example.test|Fixture User/);
 await(await f.call(board,{headers:essential,status:403})).json();
 const quote={amountCents:20000,scope:'Reset and finish trim at the listed rooms.',materials:'Customer supplies',signature:'Fixture Pro',lawfulWork:true};
 const submit=(job,status,headers=pro,body=quote)=>f.call(board+'/'+job.jobId+'/estimate',{headers,body,status});
 await(await submit(lastJobs[0],400,pro,{...quote,amountCents:500001})).json();
 await(await submit(lastJobs[0],409,elite)).json();
 const first=await(await submit(lastJobs[0],201)).json();
 for(const job of lastJobs.slice(1,7))await(await submit(job,201)).json();
 await(await submit(lastJobs[7],409)).json();
 assert.equal((await(await f.call(board,{headers:pro})).json()).remaining,0);
 const job=lastJobs[0],contact='/api/site-a/contact/'+job.jobId;
 await(await f.call(contact,{headers:pro,status:404})).json();
 await(await f.call('/api/site-a/customer/'+job.jobId+'/select',{headers:{'x-customer-key':job.customerKey},body:{estimateId:first.estimateId}})).json();
 assert.equal((await(await f.call(contact,{headers:pro})).json()).contact.email,'private@example.test');
 await(await f.call(contact,{headers:elite,status:404})).json();
});

import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import worker from '../cloudflare/worker.mjs';

const origin='https://test.invalid', root='/api/dot/contractor', now=Math.floor(Date.now()/1000);
const ownerToken='test-owner-token-only'.repeat(3), ownerSession='2a'.repeat(32);
const digest=async s=>Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))).toString('hex');
async function setup(t,flags={}){
  const conn=new DatabaseSync(':memory:'); t.after(()=>conn.close());
  for(const file of ['schema','owner-session-schema','dot-customer','dot-customer-entitlements','dot-contractor','dot-business-management-schema','dot-per-project-schema','dot-job-screening','dot-operational-policy','dot-estimate-feedback'])
    conn.exec(readFileSync(new URL('../cloudflare/'+file+'.sql',import.meta.url),'utf8'));
  conn.exec('CREATE TABLE IF NOT EXISTS spc2_job_attachments(id TEXT PRIMARY KEY,job_id TEXT NOT NULL,file_name TEXT,content_type TEXT,bytes_base64 TEXT,created_at TEXT)');
  conn.prepare('INSERT INTO spc2_owner_sessions(session_hash,owner_generation,expires_at) VALUES(?,?,?)')
    .run(await digest(ownerSession),await digest('spc2-session-generation:'+ownerToken),now+7200);
  const DB={
    prepare(sql){const stmt=conn.prepare(sql);const bind=(...params)=>({
      first:async()=>stmt.get(...params),all:async()=>({results:stmt.all(...params)}),run:async()=>({success:true,meta:stmt.run(...params)})});
      return {...bind(),bind};},
    async batch(stmts){conn.exec('BEGIN');try{const res=[];for(const stmt of stmts)res.push(await stmt.run());conn.exec('COMMIT');return res;}
      catch(e){conn.exec('ROLLBACK');throw e;}}
  };
  const env={DB,DOT_CUSTOMER_JOB_KEY_SECRET:'e3'.repeat(32),OPPORTUNITY_OWNER_TOKEN:ownerToken,...flags};
  async function act(path,{data,headers={},status=200,method=data?'POST':'GET'}={}){
    const request=new Request(origin+path,{method,headers:{...headers,...(data?{origin,'content-type':'application/json'}:{})},body:data?JSON.stringify(data):undefined});
    const result=await worker.fetch(request,env);
    const body=await result.json();
    assert.equal(result.status,status,path+' '+JSON.stringify(body));
    return body;
  }
  async function registerAndLicense(name,license='B'){
    const {id,accessKey}=await act(root+'/apply',{data:{providerType:'contractor',business:name,email:'license@example.test',licenseNumber:'123456'},status:201});
    await act(root+'/owner/license',{data:{contractorId:id,decision:'approve',validUntil:now+7200,scopes:[license],note:'Fixture verified'},headers:owner});
    return {id,accessKey,headers:{'x-contractor-key':accessKey}};
  }
  function enroll(id,tier,{starts=now-60,ends=now+3600,status='active'}={}){
    conn.prepare('INSERT INTO dot_contractor_entitlements VALUES(?,?,?,?,?,?)').run(crypto.randomUUID(),id,tier,starts,ends,status);
  }
  function seedJob({industry='construction',limit=3}={}){
    const id=crypto.randomUUID(),key='73'.repeat(32);
    return digest(key).then(h=>{
      conn.prepare("INSERT INTO spc2_jobs(id,industry,title,description,city,customer_private,customer_key_hash,bid_limit,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
        .run(id,industry,'Customer private title','Raw scope not for boards','Fontana',JSON.stringify({name:'Private Customer',email:'hidden@example.test',phone:'909-555-0000',address:'123 Secret Road'}),h,limit,'open','2026-12-10','2026-12-10');
      return {id,headers:{'x-customer-key':key}};
    });
  }
  const owner={cookie:'__Host-spc2_owner='+ownerSession,'x-spc2-session':'1'};
  async function route(job,tier='contractor-contractor1',{status=201,projectValueCents=1000000,custom={}}={}){
    return act(root+'/owner/route',{data:{jobId:job.id,tier,projectValueCents,licenseScope:'B',title:'Concrete replacement',city:'Fontana',scope:'Replace exterior concrete in marked area.',privacyReviewed:true,...custom},headers:owner,status});
  }
  return {act,owner,conn,registerAndLicense,enroll,seedJob,route,env};
}

const offer={scope:'Remove and replace exterior concrete.',materials:'Concrete and dowels',signedBy:'Test Contractor',signatureConsent:true,totalCents:800000};
test('Worker flags leave existing posting open; new account, contractor, and Per Project routes disabled by default',async t=>{
  const s=await setup(t);
  await s.act(root+'/account',{status:503});
  await s.act('/api/customer/account',{status:503});
  await s.act('/api/bids/per-project',{status:503});
  await s.act('/api/dot-business-management/intake',{status:503});
  const job=await s.act('/api/jobs',{status:201,data:{industry:'construction',title:'Front steps',description:'We need the front steps replaced.',city:'Fontana',name:'Fixture',email:'a@b.test',bidLimit:2,rulesAccepted:true,consent:true}});
  assert.match(job.customerKey,/^[a-f0-9]{64}$/);
});
test('Worker customer registration gates both divisions, rejects false entitlement and links a permitted job privately',async t=>{
  const s=await setup(t,{DOT_CUSTOMER_WORKFLOWS:'1'});
  const account=await s.act('/api/customer/account',{status:201,data:{name:'Fixture Customer'}});
  const headers={'x-customer-account':account.key};
  const post={industry:'construction',title:'Front steps',description:'We need the front steps painted.',city:'Fontana',name:'Fixture Customer',email:'a@b.test',bidLimit:2,rulesAccepted:true,consent:true,jobComplexity:'basic',materialsSource:'customer',laborCents:20000};
  await s.act('/api/jobs',{status:401,data:post});
  await s.act('/api/jobs',{status:402,headers,data:{...post,laborCents:20001,paid:true}});
  await s.act('/api/jobs',{status:422,headers,data:{...post,jobComplexity:'unknown'}});
  const r=await s.act('/api/jobs',{status:201,headers,data:post});
  const profile=s.conn.prepare('SELECT id FROM spc2_customer_accounts').get();
  const link=s.conn.prepare('SELECT encrypted_job_key FROM spc2_customer_account_jobs').get();
  assert.notEqual(link.encrypted_job_key,r.customerKey);
  s.conn.prepare('INSERT INTO dot_customer_entitlements VALUES(?,?,?,?,?)').run('synthetic-verified',profile.id,now-10,now+3600,'active');
  for(const industry of ['construction','automotive'])await s.act('/api/jobs',{status:201,headers,data:{...post,industry,laborCents:20001,materialsSource:'professional'}});
  const {jobs}=await s.act('/api/customer/account',{headers});
  assert.equal(jobs.length,3);
  assert.equal(jobs.find(j=>j.id===r.jobId).key,r.customerKey);
  assert.equal(jobs.some(j=>JSON.stringify(j).includes('@')),false);
});
test('Worker Contractor exact-tier access, license scope, privacy review, ownership and selected-only contact',async t=>{
  const s=await setup(t,{DOT_CONTRACTOR_APPROVED_TERMS:'1'});
  const p=await s.registerAndLicense('Independent Contractor');
  const q=await s.registerAndLicense('Other Contractor');
  const mismatch=await s.registerAndLicense('Different Classification','C8');
  s.enroll(p.id,'contractor-contractor2');
  s.enroll(q.id,'contractor-contractor1');
  s.enroll(mismatch.id,'contractor-contractor1');
  const job=await s.seedJob();
  await s.act(root+'/board/contractor-contractor1',{headers:p.headers,status:403});
  await s.route(job,'contractor-contractor1',{status:400,projectValueCents:4000001});
  await s.route(job,'contractor-contractor1',{status:400,custom:{privacyReviewed:false}});
  await s.route(job,'contractor-contractor1',{status:400,custom:{scope:'Call 909-555-0000 about this job.'}});
  await s.route(job,'contractor-contractor1',{status:201,projectValueCents:4000000});
  const auto=await s.seedJob({industry:'automotive'});
  await s.route(auto,'contractor-contractor1',{status:409});
  assert.equal((await s.act(root+'/board/contractor-contractor2',{headers:p.headers})).jobs.length,0);
  assert.equal((await s.act(root+'/board/contractor-contractor1',{headers:mismatch.headers})).jobs.length,0);
  s.enroll(p.id,'contractor-contractor1');
  const board=await s.act(root+'/board/contractor-contractor1',{headers:p.headers});
  assert.equal(board.jobs.length,1);
  assert.doesNotMatch(JSON.stringify(board),/hidden@example.test|customer_private|Raw scope|Secret Road/);
  const url=root+'/board/contractor-contractor1/'+job.id+'/estimates';
  await s.act(url,{headers:p.headers,data:{...offer,lineItems:[{label:'Concrete',cents:800000}]},status:400});
  const first=await s.act(url,{headers:p.headers,data:offer,status:201});
  const second=await s.act(url,{headers:q.headers,data:offer,status:201});
  await s.act(url,{headers:p.headers,data:offer,status:409});
  await s.act(root+'/contact/'+job.id,{headers:p.headers,status:404});
  const own=root+'/customer/'+job.id;
  await s.act(own,{headers:{'x-customer-key':'b1'.repeat(32)},status:404});
  assert.equal((await s.act(own,{headers:job.headers})).estimates.length,2);
  await s.act(own+'/rating',{headers:job.headers,data:{stars:3},status:409});
  await s.act(own+'/select',{headers:job.headers,data:{estimateId:first.estimateId}});
  await s.act(own+'/select',{headers:job.headers,data:{estimateId:second.estimateId},status:409});
  await s.act(own+'/rating',{headers:job.headers,data:{stars:4},status:201});
  await s.act(root+'/contact/'+job.id,{headers:q.headers,status:404});
  assert.equal((await s.act(root+'/contact/'+job.id,{headers:p.headers})).contact.email,'hidden@example.test');
  assert.equal((await s.act(root+'/board/contractor-contractor1',{headers:q.headers})).jobs.length,0);
});
test('Worker enforces estimate slots and per-tier periods; Contractor 3 requires itemized totals',async t=>{
  const s=await setup(t,{DOT_CONTRACTOR_APPROVED_TERMS:'1'});
  const p=await s.registerAndLicense('Period Contractor');
  const q=await s.registerAndLicense('Expired Contractor');
  s.enroll(p.id,'contractor-contractor1');
  s.enroll(p.id,'contractor-contractor3');
  s.enroll(q.id,'contractor-contractor1',{starts:now-120,ends:now-5});
  await s.act(root+'/board/contractor-contractor1',{headers:q.headers,status:403});
  for(let i=0;i<8;i++){
    const job=await s.seedJob({limit:1});await s.route(job);
    await s.act(root+'/board/contractor-contractor1/'+job.id+'/estimates',{headers:p.headers,data:offer,status:i<7?201:409});
  }
  const job=await s.seedJob(); await s.route(job,'contractor-contractor3');
  const url=root+'/board/contractor-contractor3/'+job.id+'/estimates';
  await s.act(url,{headers:p.headers,data:offer,status:400});
  await s.act(url,{headers:p.headers,data:{...offer,lineItems:[{label:'Concrete',cents:1}]},status:400});
  await s.act(url,{headers:p.headers,data:{...offer,lineItems:[{label:'Concrete',cents:800000}]},status:201});
});

test('Site B account counters track paid periods independently; browsing and failed estimates do not consume credits',async t=>{
 const s=await setup(t,{DOT_CONTRACTOR_APPROVED_TERMS:'1'});
 const p=await s.registerAndLicense('Independent periods');
 const family=root+'/board/';
 const a='contractor-contractor1', b='contractor-contractor2', c='contractor-contractor3';
 const options={headers:p.headers};
 s.enroll(p.id,a,{starts:now-200,ends:now+200});
 s.enroll(p.id,b,{starts:now-20,ends:now+4000});
 s.enroll(p.id,c,{starts:now+10,ends:now+3600});
 assert.throws(()=>s.enroll(p.id,a,{starts:now-100,ends:now+3600}),/Overlapping/);
 const summary=async()=>Object.fromEntries((await s.act(root+'/account',options)).allowances.map(x=>[x.tier,x]));
 const before=await summary();
 assert.deepEqual(Object.keys(before),[a,b]);
 assert.equal(before[a].remaining,7);
 assert.equal(before[b].remaining,6);
 assert.equal(before[a].periodEnd,new Date((now+200)*1000).toISOString());
 const j=await s.seedJob();await s.route(j,a);
 const endpoint=family+a+'/'+j.id+'/estimates';
 await s.act(family+a,options);
 assert.equal((await summary())[a].remaining,7);
 await s.act(endpoint,{...options,data:{...offer,signatureConsent:false},status:400});
 assert.equal((await summary())[a].remaining,7);
 await s.act(endpoint,{...options,data:offer,status:201});
 await s.act(endpoint,{...options,data:offer,status:409});
 assert.equal((await summary())[a].remaining,6);
 assert.equal((await summary())[b].remaining,6);
 s.conn.prepare('UPDATE dot_contractor_entitlements SET period_end=? WHERE contractor_id=? AND tier=?').run(now-5,p.id,a);
 s.enroll(p.id,a,{starts:now-4,ends:now+4000});
 assert.equal((await summary())[a].remaining,7);
 await s.act(root+'/board/contractor-1',{...options,status:404});
});

test('Site B estimating assistance and scheduling enforce tier rules and separate customer estimate from private costs',async t=>{
 const s=await setup(t,{DOT_CONTRACTOR_APPROVED_TERMS:'1'});
 const p=await s.registerAndLicense('Worksheet Company'), other=await s.registerAndLicense('Other Company');
 const [std,mid,detailed]=['contractor-contractor1','contractor-contractor2','contractor-contractor3'];
 for(const tier of [std,mid,detailed])s.enroll(p.id,tier);
 const options={headers:p.headers};
 const q=[{kind:'material',label:'Base material',unit:'ton',quantityMilli:10500,unitRateCents:7000},
    {kind:'labor',label:'Crew',unit:'hour',quantityMilli:2000,unitRateCents:12000},
    {kind:'equipment',label:'Compactor',unit:'day',quantityMilli:1000,unitRateCents:60000}];
 const calculated=157500;
 const give=async tier=>{const j=await s.seedJob();await s.route(j,tier);return [root+'/board/'+tier+'/'+j.id+'/estimates',j];};
 const [url1]=await give(std);
 await s.act(url1,{...options,data:{...offer,totalCents:calculated,worksheet:q},status:400});
 const [url2,j2]=await give(mid);
 await s.act(url2,{...options,data:{...offer,totalCents:calculated,worksheet:q,schedule:'Five days'},status:400});
 await s.act(url2,{...options,data:{...offer,totalCents:calculated+1,worksheet:q},status:400});
 const saved=await s.act(url2,{...options,data:{...offer,totalCents:calculated,worksheet:q},status:201});
 const own=(await s.act(root+'/estimates/'+saved.estimateId,options)).estimate;
 assert.equal(own.estimateType,'semi-complex');
 assert.equal(own.worksheet[0].amountCents,73500);
 await s.act(root+'/estimates/'+saved.estimateId,{headers:other.headers,status:404});
 const publicToCustomer=(await s.act(root+'/customer/'+j2.id,{headers:j2.headers})).estimates[0];
 assert.equal(publicToCustomer.estimateType,'semi-complex');
 assert.deepEqual(publicToCustomer.lineItems,[]);
 assert.equal(publicToCustomer.worksheet,undefined);
 const [url3,j3]=await give(detailed);
 const lineItems=[{label:'Base material',cents:73500},{label:'Crew',cents:24000},{label:'Compactor',cents:60000}];
 await s.act(url3,{...options,data:{...offer,totalCents:calculated,worksheet:q,schedule:'Five days',lineItems:[{label:'Unrelated',cents:calculated}]},status:400});
 const itemized=await s.act(url3,{...options,data:{...offer,totalCents:calculated,worksheet:q,schedule:'Five days',lineItems},status:201});
 const delivered=(await s.act(root+'/customer/'+j3.id,{headers:j3.headers})).estimates[0];
 assert.equal(delivered.id,itemized.estimateId);
 assert.equal(delivered.schedule,'Five days');
 assert.deepEqual(delivered.lineItems,lineItems);
});

test('each Site B level stops at its own confirmed number of accepted signed estimates',async t=>{
 const s=await setup(t,{DOT_CONTRACTOR_APPROVED_TERMS:'1'});
 const p=await s.registerAndLicense('All tiers contractor');
 for(const [tier,limit,projectCents] of [
  ['contractor-contractor1',7,4_000_000],['contractor-contractor2',6,20_000_000],['contractor-contractor3',12,50_000_000]
 ]){
  s.enroll(p.id,tier);
  const nearCap=await s.seedJob();await s.route(nearCap,tier,{projectValueCents:projectCents+1,status:400});
  for(let index=0;index<=limit;index++){
   const job=await s.seedJob({limit:1});
   await s.route(job,tier,{projectValueCents:projectCents});
   const data={...offer,totalCents:projectCents,...(limit===12?{lineItems:[{label:'Labor and materials',cents:projectCents}]}:{})};
   await s.act(root+'/board/'+tier+'/'+job.id+'/estimates',{headers:p.headers,data,status:index<limit?201:409});
  }
 }
 const {allowances}=await s.act(root+'/account',{headers:p.headers});
 assert.deepEqual(allowances.map(({used,remaining})=>[used,remaining]),[[7,0],[6,0],[12,0]]);
});

test('screening-backed policy and explicit customer fourth estimate are enforced on the real Worker',async t=>{
 const s=await setup(t,{DOT_MANAGER_DUTIES:'1',DOT_JOB_SCREENING:'1',DOT_CONTRACTOR_APPROVED_TERMS:'1',DOT_ESTIMATE_FEEDBACK:'1'});
 const activeRule='spc2-2026-12-10';
 const a=await s.act('/api/customer/account',{status:201,data:{name:'Fixture Customer'}});
 const h={'x-customer-account':a.key};
 const intake={industry:'construction',title:'Sidewalk work',description:'Replace several damaged panels along the paved walkway.',city:'Fontana',name:'Fixture customer',phone:'909-555-0100',bidLimit:3,rulesAccepted:true,consent:true,jobComplexity:'non-basic',materialsSource:'professional',laborCents:900000,measurements:'Four sections, three feet wide.'};
 await s.act('/api/jobs',{headers:h,data:{...intake,rulesVersion:'old'},status:422});
 assert.equal(s.conn.prepare('SELECT COUNT(*) n FROM spc2_jobs').get().n,0);
 const pending=await s.act('/api/jobs',{headers:h,data:{...intake,rulesVersion:activeRule},status:201});
 assert.equal(pending.status,'pending_screening');
 assert.equal(s.conn.prepare("SELECT policy_version FROM dot_operational_acceptance WHERE record_id=? AND kind='job'").get(pending.jobId).policy_version,activeRule);
 await s.route({id:pending.jobId},'contractor-contractor1',{status:409});
 // Qualified synthetic fixtures are controlled from SQLite, never browser-supplied status or money.
 const account=s.conn.prepare('SELECT id FROM spc2_customer_accounts').get().id;
 s.conn.prepare('INSERT INTO dot_customer_entitlements VALUES(?,?,?,?,?)').run('verified-test',account,now-60,now+3600,'active');
 const checked={decision:'paid',projectCents:1000000,laborCents:900000,complexity:'complex',materialsSource:'professional'};
 s.conn.prepare("UPDATE dot_job_screening SET state='reviewed',version=version+1,assessment_json=?,last_actor='manager',last_action='assess' WHERE job_id=?").run(JSON.stringify(checked),pending.jobId);
 await s.act('/api/proconnect-admin/jobs/'+pending.jobId+'/publish',{headers:s.owner,data:{version:2}});
 const job={id:pending.jobId,headers:{'x-customer-key':pending.customerKey}};
 await s.route(job,'contractor-contractor1',{projectValueCents:999999,status:409});
 await s.route(job);
 const bidders=await Promise.all(Array.from({length:5},(_,i)=>s.registerAndLicense('Fixture Contractor '+i)));
 for(const b of bidders)s.enroll(b.id,'contractor-contractor1');
 const path=root+'/board/contractor-contractor1/'+job.id+'/estimates', extraPath='/api/jobs/'+job.id+'/fourth';
 const signed={...offer,rulesAccepted:true,rulesVersion:activeRule};
 await s.act(path,{headers:bidders[0].headers,data:offer,status:422});
 await s.act(extraPath,{headers:job.headers,data:{approveFourth:true},status:409});
 const received=[];
 for(let i=0;i<3;i++)received.push(await s.act(path,{headers:bidders[i].headers,data:signed,status:201}));
 assert.equal(s.conn.prepare("SELECT COUNT(*) n FROM dot_operational_acceptance WHERE kind='estimate' AND policy_version=?").get(activeRule).n,3);
 await s.act(path,{headers:bidders[3].headers,data:signed,status:409});
 await s.act(extraPath,{headers:job.headers,data:{approveFourth:false},status:400});
 await s.act(extraPath,{headers:job.headers,data:{approveFourth:true}});
 await s.act(extraPath,{headers:job.headers,data:{approveFourth:true},status:409});
 assert.equal((await s.act('/api/jobs/'+job.id,{headers:job.headers})).remainingSlots,1);
 await s.act(path,{headers:bidders[3].headers,data:signed,status:201});
 await s.act(path,{headers:bidders[4].headers,data:signed,status:409});
 await s.act(root+'/customer/'+job.id+'/select',{headers:job.headers,data:{estimateId:received[0].estimateId}});
 assert.equal((await s.act('/api/jobs/'+job.id,{headers:job.headers})).status,'selected');
});

test('operational routing distinguishes Site A, exact Contractor ceilings, Automotive and unresolved work',async()=>{
 const {recommendDotJobRoute,allowedDotSiteBRouting}=await import('../cloudflare/dot-operational-policy.mjs');
 const basic={decision:'free',laborCents:20000,projectCents:20000,complexity:'basic',materialsSource:'customer'};
 assert.equal(recommendDotJobRoute({industry:'construction',assessment:basic}).division,'site-a');
 assert.equal(recommendDotJobRoute({industry:'automotive',assessment:basic}).division,'automotive');
 assert.equal(recommendDotJobRoute({industry:'construction',assessment:{...basic,laborCents:20001}}).division,'hold');
 const c={decision:'paid',laborCents:4000000,projectCents:4000001,complexity:'complex',materialsSource:'professional'};
 assert.equal(recommendDotJobRoute({industry:'construction',assessment:c}).boardKey,'contractor-contractor2');
 assert.equal(allowedDotSiteBRouting({assessment:c,requestedTier:'contractor-contractor1',boardValueCents:3999999}),false);
 assert.equal(allowedDotSiteBRouting({assessment:c,requestedTier:'contractor-contractor2',boardValueCents:4000001}),true);
 assert.equal(recommendDotJobRoute({industry:'construction',assessment:{...c,projectCents:50000001}}).division,'hold');
 assert.equal(recommendDotJobRoute({industry:'bids',assessment:c}).division,'hold');
});

test('Manager reads daily reports; only owner can capture or check outreach, and checks cannot authorize a send',async t=>{
 const s=await setup(t,{DOT_JOB_SCREENING:'1',DOT_DAILY_OPERATIONS_ENABLED:'1',DOT_MANAGER_ADMIN_SECRET:'7c'.repeat(32)});
 s.conn.exec(readFileSync(new URL('../cloudflare/dot-daily-operations-schema.sql',import.meta.url),'utf8'));
 let outbound=0;
 s.env.SPC2_MASTER_OUTREACH={fetch:async req=>{
  outbound++;
  assert.equal(new URL(req.url).pathname,'/internal/v1/recruitment/check');
  const data=await req.json();
  return Response.json({protocol:data.protocol,requestId:data.requestId,mode:'check',checkedHistory:true,checkedSuppression:true,checkedIdentity:true,checkedCampaign:true,outcome:'duplicate'});
 }};
 await s.act('/api/proconnect-admin/daily',{status:401});
 const wait=[];
 await worker.scheduled({scheduledTime:Date.now()},s.env,{waitUntil(p){wait.push(p);}});
 await Promise.all(wait);
 const report=(await s.act('/api/proconnect-admin/daily',{headers:s.owner})).reports;
 assert.equal(report.length,1);
 assert.equal((await s.act('/api/proconnect-admin/daily',{headers:s.owner,data:{}})).created,false);
 const base='https://proconnect-admin.internal/api/proconnect-admin/';
 const auth={'authorization':'Bearer '+s.env.DOT_MANAGER_ADMIN_SECRET,'content-type':'application/json'};
 const r=await worker.fetch(new Request(base+'daily',{headers:auth}),s.env);
 assert.equal(r.status,200);
 assert.equal((await worker.fetch(new Request(base+'daily',{method:'POST',headers:auth,body:'{}'}),s.env)).status,404);
 const input={source:'recruitment-prospect',sourceId:'REC-TEST-001',campaignId:'REC-TEST',channel:'sms',recipient:'909-555-0100',requestId:'fixture-id'};
 const denied=await worker.fetch(new Request(base+'outreach/check',{method:'POST',headers:auth,body:JSON.stringify(input)}),s.env);
 assert.equal(denied.status,404);
 assert.equal(outbound,0);
 assert.deepEqual(await s.act('/api/proconnect-admin/outreach/check',{headers:s.owner,data:input}),{outcome:'duplicate',verified:true,sendAuthorized:false});
 assert.equal(outbound,1);
 await s.act('/api/proconnect-admin/outreach/check',{headers:s.owner,data:{...input,mode:'reserve'},status:400});
 assert.equal(outbound,1);
});

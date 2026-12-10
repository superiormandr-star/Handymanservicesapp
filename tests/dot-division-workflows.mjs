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
  for(const file of ['schema','owner-session-schema','dot-customer','dot-customer-entitlements','dot-contractor','dot-business-management-schema','dot-per-project-schema'])
    conn.exec(readFileSync(new URL('../cloudflare/'+file+'.sql',import.meta.url),'utf8'));
  conn.exec('CREATE TABLE IF NOT EXISTS spc2_job_attachments(id TEXT PRIMARY KEY,job_id TEXT NOT NULL,file_name TEXT,content_type TEXT,bytes_base64 TEXT,created_at TEXT)');
  conn.prepare('INSERT INTO spc2_owner_sessions(session_hash,owner_generation,expires_at) VALUES(?,?,?)')
    .run(await digest(ownerSession),await digest('spc2-session-generation:'+ownerToken),now+7200);
  const DB={
    prepare(sql){return{bind(...params){const stmt=conn.prepare(sql);return{
      first:async()=>stmt.get(...params),all:async()=>({results:stmt.all(...params)}),run:async()=>({meta:stmt.run(...params)})};}};},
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
  async function route(job,tier='contractor-1',{status=201,projectValueCents=1000000,custom={}}={}){
    return act(root+'/owner/route',{data:{jobId:job.id,tier,projectValueCents,licenseScope:'B',title:'Concrete replacement',city:'Fontana',scope:'Replace exterior concrete in marked area.',privacyReviewed:true,...custom},headers:owner,status});
  }
  return {act,owner,conn,registerAndLicense,enroll,seedJob,route};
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
  s.enroll(p.id,'contractor-2');
  s.enroll(q.id,'contractor-1');
  s.enroll(mismatch.id,'contractor-1');
  const job=await s.seedJob();
  await s.act(root+'/board/contractor-1',{headers:p.headers,status:403});
  await s.route(job,'contractor-1',{status:400,projectValueCents:4000001});
  await s.route(job,'contractor-1',{status:400,custom:{privacyReviewed:false}});
  await s.route(job,'contractor-1',{status:400,custom:{scope:'Call 909-555-0000 about this job.'}});
  await s.route(job,'contractor-1',{status:201,projectValueCents:4000000});
  const auto=await s.seedJob({industry:'automotive'});
  await s.route(auto,'contractor-1',{status:409});
  assert.equal((await s.act(root+'/board/contractor-2',{headers:p.headers})).jobs.length,0);
  assert.equal((await s.act(root+'/board/contractor-1',{headers:mismatch.headers})).jobs.length,0);
  s.enroll(p.id,'contractor-1');
  const board=await s.act(root+'/board/contractor-1',{headers:p.headers});
  assert.equal(board.jobs.length,1);
  assert.doesNotMatch(JSON.stringify(board),/hidden@example.test|customer_private|Raw scope|Secret Road/);
  const url=root+'/board/contractor-1/'+job.id+'/estimates';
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
  assert.equal((await s.act(root+'/board/contractor-1',{headers:q.headers})).jobs.length,0);
});
test('Worker enforces estimate slots and per-tier periods; Contractor 3 requires itemized totals',async t=>{
  const s=await setup(t,{DOT_CONTRACTOR_APPROVED_TERMS:'1'});
  const p=await s.registerAndLicense('Period Contractor');
  const q=await s.registerAndLicense('Expired Contractor');
  s.enroll(p.id,'contractor-1');
  s.enroll(p.id,'contractor-3');
  s.enroll(q.id,'contractor-1',{starts:now-120,ends:now-5});
  await s.act(root+'/board/contractor-1',{headers:q.headers,status:403});
  for(let i=0;i<8;i++){
    const job=await s.seedJob({limit:1});await s.route(job);
    await s.act(root+'/board/contractor-1/'+job.id+'/estimates',{headers:p.headers,data:offer,status:i<7?201:409});
  }
  const job=await s.seedJob(); await s.route(job,'contractor-3');
  const url=root+'/board/contractor-3/'+job.id+'/estimates';
  await s.act(url,{headers:p.headers,data:offer,status:400});
  await s.act(url,{headers:p.headers,data:{...offer,lineItems:[{label:'Concrete',cents:1}]},status:400});
  await s.act(url,{headers:p.headers,data:{...offer,lineItems:[{label:'Concrete',cents:800000}]},status:201});
});

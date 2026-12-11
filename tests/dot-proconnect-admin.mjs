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

import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const root=process.env.SPC2_RELEASE??new URL('..',import.meta.url).pathname;
const worker=(await import(pathToFileURL(resolve(root,'cloudflare/worker.mjs')))).default;
const {managerProConnectAction}=await import(pathToFileURL(resolve(root,'integrations/private-manager/dot-manager-proconnect.mjs')));
const token='fake-local-ops-token-only'.repeat(2), session='af'.repeat(32), secret='e2'.repeat(32);
const sha=s=>createHash('sha256').update(s).digest('hex');
const file=name=>readFileSync(resolve(root,'cloudflare',name+'.sql'),'utf8');
const owner={'cookie':'__Host-spc2_owner='+session,'x-spc2-session':'1'};
const portal='https://portal.example', prefix='/api/proconnect-admin';
function fixture(t){
 const db=new DatabaseSync(':memory:'); t.after(()=>db.close());
 db.exec(file('owner-session-schema')+file('dot-daily-operations-schema')+file('spc2-master-records'));
 db.exec("CREATE TABLE spc2_jobs(status TEXT); INSERT INTO spc2_jobs VALUES('open')");
 db.prepare('INSERT INTO spc2_owner_sessions VALUES(?,?,?)').run(sha(session),sha('spc2-session-generation:'+token),Math.floor(Date.now()/1000)+3600);
 const env={DOT_JOB_SCREENING:'1',DOT_DAILY_OPERATIONS_ENABLED:'1',DOT_MANAGER_ADMIN_SECRET:secret,OPPORTUNITY_OWNER_TOKEN:token,
  DB:{prepare(sql){const query=db.prepare(sql);const wrap=(params=[])=>({
     first:async()=>query.get(...params)??null,
     all:async()=>({success:true,results:query.all(...params)}),
     run:async()=>({success:true,meta:{changes:query.run(...params).changes}}),
     bind:(...p)=>wrap(p),
   });return wrap();}}};
 const call=(path,headers={},payload)=>worker.fetch(new Request(portal+prefix+path,{headers:{...headers,...(payload?{origin:portal,'content-type':'application/json'}:{})},...(payload?{method:'POST',body:JSON.stringify(payload)}:{})}),env);
 const cron=async at=>{const queued=[];await worker.scheduled({scheduledTime:Date.parse(at),cron:'15 * * * *'},env,{waitUntil:p=>queued.push(p)});return Promise.all(queued);};
 return {env,db,call,cron};
}
test('release Worker scheduling plus browser-facing owner API and Manager bridge read identical private reports',async t=>{
 const {env,db,call,cron}=fixture(t);
 env.DOT_DAILY_OPERATIONS_ENABLED='0';assert.deepEqual(await cron('2026-12-10T08:15:00Z'),[]);
 assert.equal((await call('/daily',owner)).status,503);
 env.DOT_DAILY_OPERATIONS_ENABLED='1';
 const outcomes=(await Promise.all([cron('2026-12-10T08:15:00Z'),cron('2026-12-10T09:15:00Z'),cron('2026-12-10T08:15:00Z')])).flat();
 assert.equal(outcomes.filter(x=>x.created).length,1);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM dot_daily_operations').get().n,1);
 assert.equal((await call('/daily')).status,401);
 assert.equal((await call('/daily',{authorization:'Bearer '+secret})).status,401);
 const browser=await call('/daily',owner);
 assert.equal(browser.status,200);
 assert.match(browser.headers.get('cache-control'),/no-store/);
 const reports=(await browser.json()).reports;
 assert.equal(reports[0].date,'2026-12-10');
 assert.ok(reports[0].unavailableSources.includes('members'));
 const bridgeEnv={DOT_MANAGER_PROCONNECT_ENABLED:'1',DOT_MANAGER_ADMIN_SECRET:secret,PROCONNECT_ADMIN:{fetch:r=>worker.fetch(r,env)}};
 const manager=await managerProConnectAction(bridgeEnv,'command-center',{action:'proconnect-admin-daily'});
 assert.equal(manager.status,200);assert.deepEqual((await manager.json()).reports,reports);
});
test('Master index rejects duplicate source identity while outreach fails closed without separate verified authority',async t=>{
 const {db,call}=fixture(t);
 const insert=db.prepare("INSERT INTO spc2_master_records(id,category,division,source_type,source_id,title,status,created_at,updated_at) VALUES(?,'prospect','bids','fixture','fixture-1','fixture','draft',1,1)");
 insert.run('record1');assert.throws(()=>insert.run('record2'),/UNIQUE/);
 const request={source:'fixture',sourceId:'fixture-1',channel:'email',recipient:'fake@example.test',requestId:'request-1',campaignId:'campaign-1'};
 assert.equal((await call('/outreach/check',{},request)).status,401);
 const response=await call('/outreach/check',owner,request);
 assert.equal(response.status,503);
 assert.deepEqual(await response.json(),{outcome:'master_unverified',verified:false,sendAuthorized:false});
 assert.equal((await call('/outreach/check',owner,{...request,mode:'reserve'})).status,400);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM spc2_master_records').get().n,1);
});

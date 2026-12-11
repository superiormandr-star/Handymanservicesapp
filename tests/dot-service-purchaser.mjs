import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {dotServicePurchaserApi,resolveDotServicePurchaser} from '../cloudflare/dot-service-purchaser.mjs';

const origin='https://proconnect.fixture.invalid',end='/api/dot/service-purchasers';
const digest=async s=>Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))).toString('hex');
const id=()=>crypto.randomUUID();
async function setup(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 for(const file of ['owner-session-schema','dot-service-purchaser'])db.exec(readFileSync(new URL('../cloudflare/'+file+'.sql',import.meta.url),'utf8'));
 const token='Test only owner key. '.repeat(3),session='cf'.repeat(32);
 db.prepare('INSERT INTO spc2_owner_sessions(session_hash,owner_generation,expires_at) VALUES(?,?,?)')
  .run(await digest(session),await digest('spc2-session-generation:'+token),Math.floor(Date.now()/1000)+3600);
 const env={DOT_SERVICE_PURCHASER_IDENTITY:'1',OPPORTUNITY_OWNER_TOKEN:token,DB:{prepare(sql){return{bind(...v){
  const s=db.prepare(sql);return{first:()=>s.get(...v),all:()=>({results:s.all(...v)})};
 }}}}};
 const owner={cookie:'__Host-spc2_owner='+session,'x-spc2-session':'1'};
 function request(path,{headers={},data,method=data?'POST':'GET',from=origin}={}){
  return new Request(origin+end+path,{method,headers:{...headers,...(data?{origin:from,'Content-Type':'application/json'}:{})},body:data?JSON.stringify(data):undefined});
 }
 async function call(path,args={},status=200){
  const res=await dotServicePurchaserApi(request(path,args),env);
  assert.equal(res.status,status);
  assert.equal(res.headers.get('cache-control'),'private, no-store');
  return res.json();
 }
 const invite=(packageKey,requestId=id())=>call('/owner',{headers:owner,data:{packageKey,business:'Synthetic business',requestId}},201);
 const selfKey=accessKey=>({'x-service-purchaser-key':accessKey});
 const submit=(accessKey,options={})=>call('/self',{headers:selfKey(accessKey),data:{version:1,requestedScope:'Track regional eligible projects.',...options}},201);
 const resolve=(accessKey,packageKey,extra={})=>resolveDotServicePurchaser({request:request('/self',{headers:selfKey(accessKey),data:{},...extra}),env,packageKey});
 return {db,env,owner,call,invite,selfKey,submit,resolve};
}
test('all four existing packages require exact owner-invited purchaser and can only surface identity eligibility',async t=>{
 const s=await setup(t);
 for(const pkg of ['bids-monitor','bids-managed','bids-executive','business-management-premium']){
  const {purchaser,accessKey}=await s.invite(pkg);
  assert.match(accessKey,/^[0-9a-f]{64}$/);
  const persisted=s.db.prepare('SELECT key_hash FROM dot_service_purchasers WHERE id=?').get(purchaser.id);
  assert.equal(persisted.key_hash,await digest(accessKey));
  assert.equal(await s.resolve(accessKey,pkg),null);
  await s.call('/owner/'+purchaser.id,{headers:s.owner,method:'PATCH',data:{state:'approved',version:1}},409);
  await s.submit(accessKey);
  assert.equal(await s.resolve(accessKey,pkg),null);
  const decision={method:'PATCH',data:{state:'approved',version:2}};
  await s.call('/owner/'+purchaser.id,decision,401);
  await s.call('/owner/'+purchaser.id,{headers:s.owner,...decision});
  const result=await s.resolve(accessKey,pkg);
  assert.deepEqual(result,{subjectId:purchaser.id,subjectRole:pkg.startsWith('bids-')?'bids':'business-management',packageKey:pkg});
  assert.equal(await s.resolve(accessKey,pkg==='bids-monitor'?'bids-managed':'bids-monitor'),null);
  assert.equal(await s.resolve(accessKey,pkg,{from:'https://untrusted.fixture.invalid'}),null);
  assert.equal(await s.resolve(accessKey,pkg,{method:'GET',data:undefined}),null);
  assert.equal(JSON.stringify(await s.call('/owner/'+purchaser.id,{headers:s.owner})).includes(accessKey),false);
 }
});
test('identities are private, invite retries do not redisclose keys, stale reviews and PII fail closed, and revocation stops access',async t=>{
 const s=await setup(t);
 await s.call('/owner',{data:{packageKey:'bids-monitor',business:'Synthetic business',requestId:id()}},401);
 await s.call('/owner',{headers:s.owner,data:{packageKey:'bids-per-project',business:'Synthetic business',requestId:id()}},400);
 const requestId=id(),{purchaser,accessKey}=await s.invite('bids-monitor',requestId);
 const retry=await s.call('/owner',{headers:s.owner,data:{packageKey:'bids-monitor',business:'Synthetic business',requestId}},409);
 assert.equal(JSON.stringify(retry).includes(accessKey),false);
 await s.call('/self',{headers:{'x-pro-token':accessKey}},401);
 await s.call('/self',{headers:s.selfKey(accessKey),data:{version:1,requestedScope:'Call 909-555-0125 for scope.'}},400);
 await s.call('/self',{headers:s.selfKey(accessKey),data:{version:1,requestedScope:'Fixture scope note.',packageKey:'bids-executive'}},400);
 await s.submit(accessKey);
 await s.call('/owner/'+purchaser.id,{headers:s.owner,method:'PATCH',data:{state:'approved',version:1}},409);
 const decide=state=>s.call('/owner/'+purchaser.id,{headers:s.owner,method:'PATCH',data:{state,version:state==='approved'?2:3}});
 await decide('approved');await decide('revoked');
 await s.call('/self',{headers:s.selfKey(accessKey)},401);
 assert.equal(await s.resolve(accessKey,'bids-monitor'),null);
 assert.deepEqual(s.db.prepare('SELECT state FROM dot_service_purchaser_events ORDER BY version').all().map(x=>x.state),['invited','submitted','approved','revoked']);
 assert.throws(()=>s.db.exec('DELETE FROM dot_service_purchaser_events'),/append-only/);
});
test('disabled flag and expired invitation reject action and checkout eligibility',async t=>{
 const s=await setup(t),old=Date.now()-200;
 const raw='83'.repeat(32);
 s.db.prepare("INSERT INTO dot_service_purchasers(id,key_hash,role,package_key,business,state,invited_at,expires_at,changed_at) VALUES(?,?,'bids','bids-managed','Sample business','invited',?,?,?)")
  .run(id(),await digest(raw),old-1,old,old-1);
 await s.call('/self',{headers:s.selfKey(raw),data:{version:1,requestedScope:'Sample request'}},401);
 const current=await s.invite('business-management-premium');
 s.env.DOT_SERVICE_PURCHASER_IDENTITY='0';
 await s.call('/self',{headers:s.selfKey(current.accessKey)},503);
 assert.equal(await s.resolve(current.accessKey,'business-management-premium'),null);
});

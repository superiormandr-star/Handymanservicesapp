import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {dotBusinessManagementApi} from '../cloudflare/dot-business-management.mjs';
import {opportunityApi} from '../cloudflare/opportunity.mjs';

const origin='https://example.test', route='/api/dot-business-management/intake';
const createSchema=readFileSync(new URL('../cloudflare/dot-business-management-schema.sql',import.meta.url),'utf8');
const authSchema=readFileSync(new URL('../cloudflare/owner-session-schema.sql',import.meta.url),'utf8');
const owner='unit-test-owner-token-0123456789abcd';
const id='f06dbcb7-da65-40fe-947f-f93b35d49f97';
function context(){
  const database=new DatabaseSync(':memory:');
  database.exec(authSchema);database.exec(createSchema);database.exec(createSchema);
  const env={DB:{prepare(sql){const stmt=database.prepare(sql);const bind=(...args)=>({
    first:async()=>stmt.get(...args),all:async()=>({results:stmt.all(...args)}),run:async()=>stmt.run(...args)
  });return {...bind(),bind};}},OPPORTUNITY_OWNER_TOKEN:owner};
  async function login(){
    const r=await opportunityApi(new Request(origin+'/api/opportunity/session/login',{
      method:'POST',headers:{origin,'x-spc2-session':'1',authorization:`Bearer ${owner}`}
    }),env);
    assert.equal(r.status,200);
    return r.headers.get('set-cookie').split(';')[0];
  }
  function hit(method='GET',cookie,data,{path='',overrides={},raw}={}){
    const headers={...(cookie?{cookie}:{}),...(method!=='GET'?{origin,'x-spc2-session':'1','content-type':'application/json; charset=utf-8'}:{}),...overrides};
    return dotBusinessManagementApi(new Request(origin+route+path,{method,headers,body:raw??(data?JSON.stringify(data):undefined)}),env);
  }
  return {database,env,login,hit};
}

test('owner session required; token alone not accepted, writes require same-origin JSON, unrelated routes pass through',async()=>{
  const {database,env,login,hit}=context();
  const cookie=await login();
  assert.equal((await hit()).status,401);
  assert.equal((await hit('GET',undefined,undefined,{overrides:{authorization:`Bearer ${owner}`}})).status,401);
  assert.equal((await hit('POST',cookie,{}, {overrides:{origin:'https://evil.example'}})).status,403);
  assert.equal((await hit('POST',cookie,{}, {overrides:{'content-type':'application/jsonp'}})).status,403);
  assert.equal(await dotBusinessManagementApi(new Request(origin+'/api/jobs'),env),null);
  assert.equal(database.prepare('SELECT count(*) n FROM spc2_business_management_intake').get().n,0);
  database.close();
});

test('persisted intake, retries, review and closure never grant entitlement or send anything',async()=>{
  const {database,env,login,hit}=context();
  const cookie=await login();
  const intake={requestId:id,business:'Test Company',scope:'Track bid opportunities and prepare summaries'};
  const add=await hit('POST',cookie,intake);
  assert.equal(add.status,201);
  const first=(await add.json()).item;
  assert.equal(first.status,'requested');
  assert.deepEqual(Object.keys(first).sort(),['business','created_at','id','requested_scope','status','updated_at']);
  assert.equal((await hit('POST',cookie,intake)).status,201);
  assert.equal((await hit('POST',cookie,{...intake,scope:'Different scope'})).status,409);
  assert.equal((await hit('POST',cookie,{...intake,payment_status:'paid'})).status,400);
  const list=await hit('GET',cookie);
  assert.equal(list.headers.get('cache-control'),'private, no-store');
  assert.deepEqual((await list.json()).items.map(x=>x.id),[id]);
  assert.equal((await hit('PATCH',cookie,{status:'active'},{path:'/'+id})).status,400);
  let item=(await (await hit('PATCH',cookie,{status:'reviewed'},{path:'/'+id})).json()).item;
  assert.equal(item.status,'reviewed');
  item=(await (await hit('PATCH',cookie,{status:'closed'},{path:'/'+id})).json()).item;
  assert.equal(item.status,'closed');
  assert.equal((await hit('PATCH',cookie,{status:'reviewed'},{path:'/'+id})).status,409);
  database.exec('UPDATE spc2_owner_sessions SET expires_at=0');
  assert.equal((await hit('GET',cookie)).status,401);
  assert.deepEqual(database.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(x=>x.name),['spc2_business_management_intake','spc2_owner_sessions']);
  assert.match((await dotBusinessManagementApi(new Request(origin+route),{...env,DB:undefined})).headers.get('cache-control'),/no-store/);
  database.close();
});

test('request size and malformed body handled; missing schema fails without a success',async()=>{
  const {database,login,hit}=context();
  const cookie=await login();
  assert.equal((await hit('POST',cookie,undefined,{raw:'a'.repeat(4097)})).status,413);
  assert.equal((await hit('POST',cookie,undefined,{raw:'['})).status,400);
  database.exec('DROP TABLE spc2_business_management_intake');
  assert.equal((await hit('GET',cookie)).status,503);
  database.close();
});

test('public page keeps scope review separate from the approved checkout and avoids unsupported quotas',()=>{
  const html=readFileSync(new URL('../public/business-management.html',import.meta.url),'utf8');
  assert.match(html,/\$7,000 <span>per month/);
  assert.match(html,/mailto:superiorproconnect@outlook\.com/);
  assert.match(html,/does not place an order, charge you, or activate/);
  assert.match(html,/up to two designated executives/);
  assert.match(html,/paypal\.Buttons/);
  assert.match(html,/plan_id:'P-7DS43719F4730753VNMNCV4Q'/);
  assert.match(html,/activation follows payment verification and scope review/i);
  assert.doesNotMatch(html,/<form|50 calls|5 bids|100 calls|\$100\b/i);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { managerApi } from '../cloudflare/manager-api.mjs';
import { opportunityApi } from '../cloudflare/opportunity.mjs';
import { reserveChat, chatAllowance } from '../cloudflare/manager-chat-allowance.mjs';

const origin='https://example.test';
const accountId='11111111-1111-4111-8111-111111111111';
const key='ab'.repeat(32);
const token='owner-fixture-only'.repeat(3);
const hash=async s=>Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))).toString('hex');
const read=name=>readFileSync(new URL('../cloudflare/'+name,import.meta.url),'utf8');
async function fixture() {
  const sqlite=new DatabaseSync(':memory:');
  sqlite.exec('CREATE TABLE spc2_applications (id TEXT PRIMARY KEY,access_hash TEXT,status TEXT,payment_status TEXT,industry TEXT,tier TEXT)');
  sqlite.exec(read('owner-session-schema.sql'));
  sqlite.exec(read('manager-schema.sql'));
  sqlite.prepare("INSERT INTO spc2_applications VALUES (?,?,'active','confirmed','construction','professional')").run(accountId,await hash(key));
  const DB={prepare(sql) {
    const q=sqlite.prepare(sql);
    return {bind(...args){return {first:async()=>q.get(...args)??null,all:async()=>({results:q.all(...args)}),
      run:async()=>({meta:{changes:Number(q.run(...args).changes)}})};}};
  }};
  let fail=false, lastPrompt='';
  const env={DB,OPPORTUNITY_OWNER_TOKEN:token,AI:{async run(_model,{messages}){
    if(fail) throw new Error('daily allocation reached');
    lastPrompt=messages.at(-1).content;
    return {response:'Ready to help.'};
  }}};
  const h={origin,'x-spc2-session':'1','content-type':'application/json'};
  const login=await opportunityApi(new Request(origin+'/api/opportunity/session/login',{method:'POST',headers:{...h,authorization:'Bearer '+token}}),env);
  assert.equal(login.status,200);
  const cookie=login.headers.get('set-cookie').split(';')[0];
  const call=(route,data,who='owner')=>managerApi(new Request(origin+'/api/manager'+(who==='member'?'/members/'+accountId:'')+route,{
    method:data?'POST':'GET',headers:{...h,...(who==='owner'?{cookie}:who==='member'?{'x-membership-key':key}:{})},
    body:data?JSON.stringify(data):undefined
  }),env);
  return {sqlite,DB,call,failAI:()=>{fail=true;},lastPrompt:()=>lastPrompt};
}

test('member chat allowance is server-enforced; failed provider calls are not charged; owner chat is never metered',async()=>{
  const {sqlite,call,failAI,lastPrompt}=await fixture();
  assert.equal((await call('/chat-allowance',{accountId,monthlyMessages:1},'member')).status,403);
  assert.equal((await call('/chat-allowance',{accountId,monthlyMessages:1},'anonymous')).status,401);
  assert.equal((await call('/chat-allowance',{accountId,monthlyMessages:1})).status,200);
  const long='Please review this: '+'subcontract scope. '.repeat(240)+'END OF SCOPE';
  assert.equal((await call('/chat',{prompt:long})).status,200);
  assert.ok(lastPrompt().endsWith('END OF SCOPE'));
  assert.equal((await call('/chat',{prompt:'Hello member'},'member')).status,200);
  assert.equal((await call('/chat',{prompt:'Over limit'},'member')).status,429);
  assert.equal((await call('/chat',{prompt:'Owner unaffected'})).status,200);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM spc2_manager_chat_usage').get().n,1);
  assert.equal((await call('/chat-allowance',{accountId,monthlyMessages:2})).status,200);
  failAI();
  assert.equal((await call('/chat',{prompt:'Testing provider limits'},'member')).status,429);
  assert.equal((await (await call('/chat-allowance',null,'member')).json()).chatAllowance.used,1);
});

test('member quotas stay atomic across requests, reset by UTC month, and do not assume unconfigured pricing',async()=>{
  const {DB,call}=await fixture();
  const dec=new Date('2026-12-31T23:59:00Z'),jan=new Date('2027-01-01T00:00:00Z');
  assert.equal(await reserveChat(DB,accountId,dec),null);
  assert.equal((await call('/chat-allowance',{accountId,monthlyMessages:1})).status,200);
  const reservations=await Promise.all(Array.from({length:8},()=>reserveChat(DB,accountId,dec)));
  assert.equal(reservations.filter(x=>x.month).length,1);
  assert.equal((await chatAllowance(DB,accountId,jan)).remaining,1);
  assert.equal((await reserveChat(DB,accountId,jan)).month,'2027-01');
});

test('owner estimate can be saved while a member with zero allowance cannot create one',async()=>{
  const {sqlite,call}=await fixture();
  sqlite.prepare("INSERT INTO spc2_manager_entitlements VALUES (?,'premium',0,0,100)").run(accountId);
  const estimate={service:'premium',title:'Fixture estimate',trade:'Concrete and demolition',contractor:'Fixture Contractor',customer:'Fixture Owner',
    scope:'Place and finish a concrete slab.',paymentTerms:'On completion',completion:'Two days',
    lines:[{type:'material',name:'Mix',unit:'yd',quantity:1,unitPrice:100}]};
  assert.equal((await call('/estimates',estimate,'member')).status,403);
  assert.equal((await call('/estimates',estimate)).status,201);
});

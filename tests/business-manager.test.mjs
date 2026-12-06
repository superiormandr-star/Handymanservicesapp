import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createHmac } from 'node:crypto';
import manager from '../business-manager/worker.mjs';
import { withBusinessManager } from '../business-manager/host-adapter.mjs';
import { snapshot } from '../business-manager/snapshot.cjs';

const secret = 'a'.repeat(50);
const schema = await readFile(new URL('../business-manager/schema.sql',import.meta.url),'utf8');
function database(sql = schema) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(sql);
  return { prepare(text) {
    const statement = sqlite.prepare(text);
    const bind = (...parameters) => ({
      all:async () => ({results:statement.all(...parameters)}),
      first:async () => statement.get(...parameters),
      run:async () => ({meta:statement.run(...parameters)})
    });
    return {...bind(),bind};
  }};
}
const central = (source,data,env,key=secret) => manager.fetch(new Request('https://manager.example/assistant',{
  method:data?'POST':'GET',headers:{'x-superior-app':source,'x-manager-proxy-secret':key},
  body:data ? JSON.stringify(data) : undefined
}),env);

test('authorizes both app proxies and shares durable history, memory, reminders and approvals',async () => {
  const env = {DB:database(),MANAGER_PROXY_SECRET:secret,AI_MODEL:'test',AI:{run:async (_,input) => {
    assert.match(input.messages.at(-1).content,/Gate code policy/);
    return {response:'Draft estimate'};
  }}};
  assert.equal((await central('command-center',null,env,'invalid')).status,401);
  assert.equal((await central('other',null,env)).status,401);
  assert.equal((await central('command-center',{action:'remember',note:'Gate code policy'},env)).status,200);
  assert.equal((await central('proconnect-one',{action:'remind',note:'Call supplier',dueAt:'2027-01-02T12:00:00-08:00'},env)).status,200);
  assert.equal((await central('proconnect-two',{action:'chat',prompt:'Estimate help'},env)).status,200);
  await central('proconnect-one',{action:'review',note:'Publish the proposed quote'},env);
  const state = await (await central('command-center',null,env)).json();
  assert.equal(state.messages[0].reply,'Draft estimate');
  assert.equal(state.messages[0].source,'proconnect-two');
  assert.equal(state.memory[0].note,'Gate code policy');
  assert.equal(state.reminders[0].due_at,'2027-01-02T20:00:00.000Z');
  const id = state.approvals[0].id;
  assert.equal((await central('command-center',{action:'decide',id,decision:'approved'},env)).status,200);
  assert.equal((await central('command-center',{action:'decide',id,decision:'rejected'},env)).status,409);
  assert.equal((await central('command-center',{action:'complete',id:state.reminders[0].id},env)).status,200);
  assert.deepEqual((await (await central('proconnect-one',null,env)).json()).reminders,[]);
});

test('reports empty, unavailable and unconfigured operations independently',async () => {
  const env = {DB:database(),MANAGER_PROXY_SECRET:secret,
    COMMAND_DB:database('CREATE TABLE records (kind TEXT,status TEXT);'),
    PROCONNECT_TWO_DB:database('CREATE TABLE spc2_jobs (status TEXT);')};
  const incoming = snapshot({jobs:[],profiles:[],intake:[]});
  const result = await (await central('proconnect-one',{action:'operations',snapshot:incoming},env)).json();
  assert.equal(result.operations['proconnect-one'].snapshot.contractors,0);
  assert.deepEqual(result.operations['proconnect-one'].snapshot.bids,{});
  assert.equal(result.operations['proconnect-two'].status,'unavailable');
  assert.deepEqual(result.operations['command-center'],{status:'reachable',snapshot:{documents:{}}});
  assert.equal((await central('command-center',{action:'opportunities',prompt:'repair'},env)).status,503);
  assert.equal((await central('command-center',{action:'email-draft',mailbox:'outlook'},env)).status,503);
});

test('enforces host owner session and same-origin writes before forwarding',async () => {
  const app = withBusinessManager({fetch:async () => new Response('original')},{
    source:'command-center',authorized:async req=>req.headers.get('cookie') === 'session=active',
    pages:new Set(),clientScript:'/* client */'
  });
  const url = 'https://command.example/api/admin/business-manager';
  const env = {BUSINESS_MANAGER:{fetch:req=>manager.fetch(req,{DB:database(),MANAGER_PROXY_SECRET:secret})},MANAGER_PROXY_SECRET:secret};
  assert.equal((await app.fetch(new Request(url),env)).status,401);
  assert.equal((await app.fetch(new Request(url,{headers:{cookie:'session=active'}}),env)).status,200);
  assert.equal((await app.fetch(new Request(url,{method:'POST',headers:{origin:'https://elsewhere.example',cookie:'session=active'}}),env)).status,403);
  const result = await app.fetch(new Request(url,{method:'POST',headers:{origin:'https://command.example',cookie:'session=active','content-type':'application/json'},body:'{"action":"remember","note":"Test"}'}),env);
  assert.equal(result.status,200);
  assert.equal((await result.json()).memory[0].note,'Test');
  assert.equal(await (await app.fetch(new Request('https://command.example/other'),env)).text(),'original');
});

test('validates real Twilio signature format and deduplicates message callbacks',async () => {
  const env = {DB:database(),MANAGER_PROXY_SECRET:secret,TWILIO_AUTH_TOKEN:'test-token',TWILIO_ACCOUNT_SID:'test-account',PHONE_FORWARD_TO:'+19095550123'};
  const request = (path,form,signature = true) => {
    const url = 'https://manager.example'+path;
    const payload = new URLSearchParams({AccountSid:env.TWILIO_ACCOUNT_SID,...form});
    const signed = url + [...payload.keys()].sort().map(k=>k+payload.get(k)).join('');
    return new Request(url,{method:'POST',body:payload,headers:{
      'x-twilio-signature':signature?createHmac('sha1',env.TWILIO_AUTH_TOKEN).update(signed).digest('base64'):'invalid'
    }});
  };
  assert.equal((await manager.fetch(request('/phone/answer',{},false),env)).status,403);
  const answer = await (await manager.fetch(request('/phone/answer',{}),env)).text();
  assert.match(answer,/<Dial.*\+19095550123/);
  const fallback = await (await manager.fetch(request('/phone/forward-result',{DialCallStatus:'no-answer'}),env)).text();
  assert.match(fallback,/<Gather input="speech"/);
  assert.match(fallback,/transcribed message/);
  const form = {CallSid:'CA'+'1'.repeat(32),From:'+19095550127',SpeechResult:'Can you repair the & fence?'};
  await manager.fetch(request('/phone/message',form),env);
  await manager.fetch(request('/phone/message',form),env);
  const state = await (await central('proconnect-two',null,env)).json();
  assert.equal(state.calls.length,1);
  assert.equal(state.calls[0].message,form.SpeechResult);
});

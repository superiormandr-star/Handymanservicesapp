import test from 'node:test';
import assert from 'node:assert/strict';
import { conversation } from '../cloudflare/manager-chat.mjs';

function harness(replies = []) {
  const history = [], system = [], inputs=[];
  const db = {prepare:sql=>({bind:(...args)=>({
    all:async()=>({results:sql.includes('conversation') ? [...history].reverse() : []}),
    run:async()=>{history.push({prompt:args[3],reply:args[4]});}
  })})};
  const ai={run:async(_model,{messages})=>{
    system.push(messages[0].content);
    inputs.push(messages);
    if (!replies.length) throw new Error('Unexpected model call');
    return {response:replies.shift()};
  }};
  const ask=async (prompt,opts={})=>conversation({
    db,ai,account:{id:'owner',service:'owner'},mode:'business',request:{method:'POST'},data:{prompt},tools:{},...opts
  }).then(async response=>({status:response.status,...await response.json()}));
  return {ask,system,history,inputs};
}

test('answers the slab follow-up without asking for dimensions again',async()=>{
  const {ask,system}=harness();
  assert.equal((await ask('If I pour a 40 foot long by 30 foot wide piece of concrete, how much concrete do I need?')).reply,'How thick are you pouring the slab?');
  const reply=(await ask('4 inches')).reply;
  assert.match(reply,/14\.81 cubic yards/);
  assert.match(reply,/16\.3 cubic yards with 10% extra/);
  assert.equal(system.length,0);
});

test('uses a specified waste allowance for a complete slab question',async()=>{
  const {ask}=harness();
  assert.equal((await ask('How much concrete do I need for a 24 ft by 18 ft slab, 6 inches thick with 0% waste?')).reply,
    'You need 8 cubic yards of concrete. Plan for 8 cubic yards with 0% extra.');
});

test('open-ended chat is not given a command schema',async()=>{
  const {ask,system}=harness(['Ha. What did she say?']);
  const result=await ask('You will not believe what my sister said today.',{tools:{task:()=>assert.fail(),estimate:()=>assert.fail()}});
  assert.equal(result.reply,'Ha. What did she say?');
  assert.doesNotMatch(system[0],/Available operations:/);
});

test('owner back-office write requests become review cards without invoking a write',async()=>{
  const {ask,system}=harness(['{"action":"task","payload":{"title":"Review invitation","kind":"task"}}']);
  const result=await ask('Save a task for me to review the invitation.',{tools:{task:()=>assert.fail('owner chat must not write')}});
  assert.match(result.reply,/Nothing was saved/);
  assert.equal(result.actionDraft.kind,'task');
  assert.equal(result.actionDraft.payload.title,'Review invitation');
  assert.match(system[0],/Available operations:/);
});

test('directly parsed owner lead requests cannot bypass review',async()=>{
  const {ask,system}=harness();
  const result=await ask('Save lead name: Acme; location: Fontana; job: Painting a shop; source: Saved note',{tools:{leads:()=>assert.fail('owner chat must not write')}});
  assert.match(result.reply,/Nothing was saved/);
  assert.equal(result.actionDraft.kind,'lead');
  assert.equal(result.actionDraft.payload.name,'Acme');
  assert.equal(system.length,0);
});

test('personal chat stays owner-only and does not persist turns',async()=>{
  const {ask,history}=harness(['What’s up?']);
  const denied=await ask('hello',{mode:'personal',account:{id:'member',service:'premium'}});
  assert.equal(denied.status,403);
  const allowed=await ask('hello',{mode:'personal'});
  assert.equal(allowed.reply,'What’s up?');
  assert.deepEqual(history,[]);
});

test('structured tool text is never routed into casual reply',async()=>{
  const {ask}=harness(['{"action":"task","payload":{}}','Happy to help. What’s the project?']);
  const result=await ask('Guess what happened at work today');
  assert.equal(result.reply,'Happy to help. What’s the project?');
});

test('the two lines from Oscar’s screenshot receive normal answers without a provider call',async()=>{
  const {ask,system}=harness();
  assert.equal((await ask('hello')).reply,'Hey. What are we working on?');
  assert.equal((await ask('okay relax')).reply,'Got it.');
  assert.equal(system.length,0);
});

test('legacy tool chatter cannot contaminate a new reply or appear in its rewrite',async()=>{
  const {ask,history,inputs}=harness(['The authorizedMemory is empty. Pick from server operations.','Tell me the room size and I can price the flooring.']);
  history.push({prompt:'Old screenshot',reply:'There are no available server operations.'});
  const result=await ask('Can you help me with flooring?');
  assert.match(result.reply,/room size/);
  assert.equal(inputs.length,2);
  for (const input of inputs) assert.ok(!input.some(message=>message.role==='assistant' && /server operations/i.test(message.content)));
});

test('owner slab revisions after complete answers and casual turns stay on one job',async()=>{
  const {ask,system}=harness();
  assert.match((await ask('How much concrete for my 40-by-30-foot slab, 4 inches thick?')).reply,/14\.81 cubic yards/);
  await ask('Thanks');
  assert.match((await ask('What if I make it 5 inches?')).reply,/18\.52 cubic yards/);
  assert.match((await ask('Make it 6 inches instead.')).reply,/22\.22 cubic yards/);
  assert.equal(system.length,0);
});

test('new topics do not carry old slab dimensions into an ambiguous request',async()=>{
  const {ask,system}=harness(['What are the dimensions of the new job?','Which project are we on?']);
  await ask('How much concrete for a 40 ft by 30 ft slab, 4 inches thick?');
  await ask('New project: help me with the washout.');
  assert.match((await ask('Make it 5 inches instead.')).reply,/Which project/);
  assert.equal(system.length,2);
  assert.match(system[1],/Do not roleplay/);
});

test('owner quotes get an honest margin check, with no provider call',async()=>{
  const {ask,system}=harness();
  assert.match((await ask('I’m bidding $2,000 and the job will cost me $2,200. Sound good?')).reply,/lose \$200/);
  assert.match((await ask('My quote is $2,200. Total cost is $2,200. Good?')).reply,/breaks even/);
  assert.match((await ask('I’m charging $2,500. Total cost is $2,200.')).reply,/\$300 above the costs/);
  assert.equal(system.length,0);
});

test('partial bid costs are not treated as an all-in total or routed to a write',async()=>{
  const {ask,system}=harness(['What are your labor and overhead costs?']);
  const r=await ask('I’m bidding $2,000 and materials cost $1,000 plus freight.');
  assert.match(r.reply,/labor and overhead/);
  assert.match(system[0],/instead of endorsing the plan/);
});

test('owner chat routes an estimate to review even when asked to save it',async()=>{
  const {ask,system}=harness(['{"action":"estimate_preview","payload":{}}']);
  const response=await ask('Save this estimate.',{tools:{
    estimate:async()=>assert.fail('Only the separate Save button writes an owner estimate'),
    estimate_preview:async()=>Response.json({estimatePreview:{record:{totalCents:10000},missing:[],draft:{}}})
  }});
  assert.doesNotMatch(system[0],/\nestimate: Save/);
  assert.equal(response.estimatePreview.record.totalCents,10000);
});

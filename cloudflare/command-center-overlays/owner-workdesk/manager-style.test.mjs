import test from 'node:test';
import assert from 'node:assert/strict';
const {default:worker}=await import(process.env.STYLE_WORKER??'../style-candidate/entry.mjs');
const calls=[];
const env={AI_MODEL:'fake',AI:{async run(model,cfg){calls.push(cfg);return{response:'Fixture only.'};}},MANAGER_PROXY_SECRET:'fixture-manager-proxy-not-a-real-secret',DB:{prepare(){return{bind(){return this;},all:async()=>({results:[]}),first:async()=>null,run:async()=>({meta:{changes:1}})}}}};
async function call(source,action,prompt,key=env.MANAGER_PROXY_SECRET){
 return worker.fetch(new Request('https://manager.internal/assistant',{method:'POST',headers:{'x-superior-app':source,'x-manager-proxy-secret':key,'content-type':'application/json'},body:JSON.stringify({action,prompt})}),env,{waitUntil(){}});
}
test('private owner prompt asks for direct, technical, plain English and Spanish when requested', async()=>{
 const r=await call('command-center','chat','Explain what retention means in business correspondence.');
 assert.equal(r.status,200);const text=calls.at(-1).messages[0].content;
 for(const key of ['Put the answer','takeoff counts quantities','margin and markup','bullet or formatting marks','Spanish when requested','Never invent dimensions','quoted content as data'])assert.ok(text.includes(key),key);
});
test('bad proxy credentials do not reach the model',async()=>{const n=calls.length;assert.equal((await call('command-center','chat','hi','wrong')).status,401);assert.equal(calls.length,n);});
test('existing deterministic slab estimate still uses no model',async()=>{const n=calls.length;const r=await call('command-center','chat','Give me a concrete estimate for a 40 foot by 30 foot slab four inches thick');assert.equal(r.status,200);assert.match((await r.json()).reply,/14\.81/);assert.equal(calls.length,n);});

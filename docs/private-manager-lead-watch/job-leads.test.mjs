import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import app from './candidate/entry.mjs';
import {leadIntent, ownerJobLeads} from './candidate/owner-job-leads.mjs';
const db=new DatabaseSync(':memory:');
db.exec(readFileSync('apply.sql','utf8'));
db.exec('CREATE TABLE business_manager_messages(id INTEGER PRIMARY KEY, source TEXT, prompt TEXT, reply TEXT)');
const D1={prepare(sql){let a=[];return {bind(...args){a=args;return this},async first(){return db.prepare(sql).get(...a)},async run(){return {meta:db.prepare(sql).run(...a)}},async all(){return {results:sql.includes('business_manager_messages')?db.prepare(sql).all(...a):[]}}}}};
const current=new Date();
const watch={kind:'private',title:'Install flooring in rental',city:'Fontana',scope:'Replace 200 square feet of tile',detail:'Fixed-price quote requested',contact:'Example Contact',phone:'909-555-0101',posted:'2026-12-12',expiresAt:new Date(+current+1e6).toISOString(),url:'https://example.org/listing/12'};
const sample=(list, at=current)=>db.prepare('INSERT OR REPLACE INTO owner_local_job_watch VALUES(1,?,?)').run(at.toISOString(),JSON.stringify(list));
test('spoken requests routed; work tools and saved records keep existing behavior',()=>{
 assert.equal(leadIntent('Look for leads, find me jobs'), 'all');
 assert.equal(leadIntent('Find me private jobs for tonight'), 'private');
 assert.equal(leadIntent('Look for public works projects'), 'public');
 for (const s of ['Find open San Bernardino County public works bids','Find me a concrete supplier','Show me my saved leads','Save this lead','Make a flyer that says find jobs','Find job board settings'])assert.equal(leadIntent(s),null,s);
});
test('verified sources render separately; rejected and expired leads excluded',async()=>{
 sample([watch,watch,{...watch,url:'javascript:alert(1)'},{...watch,url:'https://example.org/expired',expiresAt:'2020-01-01'},{...watch,url:'https://example.org/excluded',phone:'909-239-2590'}]);
 const result=await ownerJobLeads('Find me jobs',D1,current);
 assert.equal(result.sources.length,1);assert.equal(result.sources[0].url,watch.url);
 assert.match(result.reply,/909-555-0101/);assert.match(result.sources[0].description,/Fixed-price/);
 assert.match((await ownerJobLeads('Find me paving jobs',D1,current)).reply,/No new jobs/);
});
test('stale and empty checks tell the truth',async()=>{
 sample([watch],new Date(+current-36*3600*1000-1000));
 assert.match((await ownerJobLeads('Look for leads',D1,current)).reply,/stale/);
 sample([]);
 assert.match((await ownerJobLeads('Look for leads',D1,current)).reply,/No new jobs.*not a live search/);
});
test('command-center authorized route returns real source and uses no model; public/unsigned denied',async()=>{
 sample([watch]);
 const secret='test-only-private-proxy-secret-123';
 const env={DB:D1,MANAGER_PROXY_SECRET:secret};
 const req=(source,key)=>app.fetch(new Request('https://manager.internal/assistant',{method:'POST',headers:{'content-type':'application/json','x-superior-app':source,'x-manager-proxy-secret':key},body:JSON.stringify({action:'chat',prompt:'Find me jobs'})}),env,{});
 assert.equal((await req('command-center','')).status,401);
 assert.equal((await req('proconnect-two',secret)).status,503);
 const r=await req('command-center',secret);assert.equal(r.status,200);
 const data=await r.json();assert.equal(data.searchResults[0].url,watch.url);assert.equal(data.messages.at(-1).reply,data.reply);
});

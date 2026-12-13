import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {workdesk} from './owner-workdesk.mjs';
const origin='https://fixture.example';
const base=origin+'/api/owner/manager/workdesk';
const schema=readFileSync(new URL('./owner-workdesk.sql',import.meta.url),'utf8');
function fixture() {
 const db=new DatabaseSync(':memory:');db.exec(schema);
 db.exec(`CREATE TABLE records(id,kind,status,created_at,data);CREATE TABLE business_manager_reminders(id,note,due_at,completed_at);
 INSERT INTO records VALUES('est-one','estimate','draft','2026-12-13','{"customer":"Fixture Customer","reviewToken":"hide-me"}'),('est-two','estimate','approved','2026-12-13','{"customer":"Closed"}');
 INSERT INTO business_manager_reminders VALUES('1','Check project photos','2026-12-14T21:00:00Z',NULL),('2','Done','2026-12-13','2026-12-14');`);
 const d1={prepare(sql){const st=db.prepare(sql);let p=[];return{bind(...v){p=v;return this},all:async()=>({results:st.all(...p)}),first:async()=>st.get(...p),run:async()=>({meta:st.run(...p)})};}};
 const invoked=[];
 const provider=async data=>{invoked.push(data);if(data.action==='calendar')return Response.json({calendar:[{summary:'Fixture walkthrough',start:{date:'2026-12-16'}},{summary:'Canceled',status:'cancelled'}]});
 if(data.action==='email-list')return Response.json({email:[{id:'msg001',subject:'Drywall',from:{emailAddress:{address:'sender@example.test'}},bodyPreview:'Can you quote a wall patch?'}]});
 if(data.action==='email-read'&&data.id==='msg001')return Response.json({email:{id:'msg001',subject:'Drywall',from:{emailAddress:{address:'sender@example.test'}},body:{contentType:'text',content:'Can you quote paint and drywall?' }}});return Response.json({},503);};
 const get=(url=base,authorized=true)=>workdesk(new Request(url),{DB:d1},async()=>authorized,provider);
 const post=(data,{authorized=true,requestOrigin=origin}={})=>workdesk(new Request(base,{method:'POST',headers:{origin:requestOrigin,'content-type':'application/json'},body:JSON.stringify(data)}),{DB:d1},async()=>authorized,provider);
 return {get,post,invoked,db};
}
const manual={action:'create',recipient:'owner@example.test',context:'Paint two walls'};
test('owner gate and same origin are required; public routes pass through',async()=>{
 const f=fixture();assert.equal((await f.get(base,false)).status,401);assert.equal((await f.get(origin+'/owner-manager-workdesk.js',false)).status,401);
 assert.equal((await f.post(manual,{authorized:false})).status,401);assert.equal((await f.post(manual,{requestOrigin:'https://other.example'})).status,403);
 assert.equal(await f.get(origin+'/owner/manager'),null);assert.equal(f.invoked.length,0);
});
test('brief uses existing estimate and follow-up records without private tokens',async()=>{
 const f=fixture();const r=await f.get();const d=await r.json();assert.equal(r.headers.get('cache-control'),'private, no-store');assert.equal(d.sendEnabled,false);
 assert.deepEqual(d.estimates.items.map(x=>x.customer),['Fixture Customer']);assert.equal(JSON.stringify(d).includes('hide-me'),false);assert.equal(d.followups.items.length,1);
 assert.equal((await (await f.post({action:'appointments'})).json()).items.length,1);
});
test('known email sender and context come from mailbox, no approval or mail send on draft',async()=>{
 const f=fixture();const d=await (await f.post({action:'inbox',mailbox:'outlook'})).json();assert.equal(d.items[0].from,'sender@example.test');
 const payload={action:'create',mailbox:'outlook',messageId:'msg001',recipient:'override@example.test'};
 const [a,b]=await Promise.all([f.post(payload),f.post(payload)]);
 assert.deepEqual([a.status,b.status].sort(),[200,201]);const draft=(await a.json()).draft;assert.equal(draft.recipient,'sender@example.test');assert.equal(draft.status,'pending');assert.equal(draft.context,'Can you quote paint and drywall?');
 assert.ok(f.invoked.every(x=>['email-read','email-list'].includes(x.action)));
});
test('approval is revision-locked; forbidden send and one winner per decision',async()=>{
 const f=fixture();const {draft}=await (await f.post(manual)).json();
 const post=(action,data={})=>f.post({id:draft.id,revision:1,action,...data});
 assert.equal((await post('edit',{...draft,subject:'Edited'})).status,200);
 assert.equal((await post('approve')).status,409);
 const [a,b]=await Promise.all([post('approve',{revision:2}),post('approve',{revision:2})]);
 assert.deepEqual([a.status,b.status].sort(),[200,409]);assert.equal((await (a.ok?a:b).json()).sent,false);
 assert.equal((await post('send')).status,400);assert.equal(f.invoked.length,0);
});
test('reject persists and cannot later be approved or bypassed by duplicate import',async()=>{
 const f=fixture();const {draft}=await (await f.post(manual)).json();
 assert.equal((await f.post({action:'reject',id:draft.id,revision:1})).status,200);
 const response=await f.post({...manual,context:'  PAINT two  walls '});const result=await response.json();assert.equal(result.duplicate,true);assert.equal(result.draft.status,'rejected');
 assert.equal((await f.post({action:'approve',id:draft.id,revision:2})).status,409);
});

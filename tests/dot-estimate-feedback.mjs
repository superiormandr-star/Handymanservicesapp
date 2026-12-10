import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {dotEstimateFeedbackApi,getDotEstimateFeedbackSummary} from '../cloudflare/dot-estimate-feedback.mjs';

const origin='https://fixture.invalid',prefix='/api/dot/estimate-feedback/';
const hash=async s=>Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))).toString('hex');
const id=()=>crypto.randomUUID();
async function setup(t){
 const conn=new DatabaseSync(':memory:');
 t.after(()=>conn.close());
 for (const n of ['schema','owner-session-schema','dot-contractor','dot-estimate-feedback'])conn.exec(readFileSync(new URL('../cloudflare/'+n+'.sql',import.meta.url),'utf8'));
 const keyCustomer='A1'.toLowerCase().repeat(32),keyOther='c1'.repeat(32),keyPro='01'.repeat(32),keyRival='02'.repeat(32);
 const a=id(),b=id(),job=id(),first=id(),second=id(),entA=id(),entB=id();
 const now=Math.floor(Date.now()/1000),iso=new Date().toISOString(),raw='03'.repeat(32),token='not-a-real-token'.repeat(3);
 conn.prepare('INSERT INTO spc2_owner_sessions(session_hash,owner_generation,expires_at) VALUES(?,?,?)')
   .run(await hash(raw),await hash('spc2-session-generation:'+token),now+3600);
 conn.prepare('INSERT INTO spc2_jobs(id,industry,title,description,city,customer_private,customer_key_hash,bid_limit,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
   .run(job,'construction','Synthetic shelf repair','Fix shelves in two rooms','Fontana',JSON.stringify({name:'Hidden Fixture Name',email:'hidden@example.test'}),await hash(keyCustomer),3,'open',iso,iso);
 const tier='contractor-contractor1';
 conn.prepare('INSERT INTO dot_contractor_board_jobs VALUES(?,?,?,?,?,?,?,?)').run(job,tier,'Shelf repair','Fontana','Fix shelves','B',150000,now);
 for(const [profile,k,ent,estimate] of [[a,keyPro,entA,first],[b,keyRival,entB,second]]){
  conn.prepare('INSERT INTO dot_contractor_profiles(id,key_hash,business,email,license_no,created_at) VALUES(?,?,?,?,?,?)')
    .run(profile,await hash(k),'Fixture Contractor','private@example.test','123456',now);
  conn.prepare('INSERT INTO dot_contractor_entitlements VALUES(?,?,?,?,?,?)').run(ent,profile,tier,now-30,now+3600,'active');
  conn.prepare('INSERT INTO dot_contractor_estimates(id,job_id,contractor_id,entitlement_id,total_cents,scope,materials,signed_by,line_items,business_name,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
    .run(estimate,job,profile,ent,100000,'Fix shelves','Wood','Fixture Signer','[]','Fixture Contractor',now);
 }
 const env={DOT_ESTIMATE_FEEDBACK:'1',DOT_CONTRACTOR_APPROVED_TERMS:'1',OPPORTUNITY_OWNER_TOKEN:token,
   DB:{prepare(sql){return {bind(...params){const stmt=conn.prepare(sql);return {
    first:async()=>stmt.get(...params),all:async()=>({results:stmt.all(...params)}),run:async()=>({meta:stmt.run(...params)})
   };}};}}};
 const customer={'x-customer-key':keyCustomer},other={'x-customer-key':keyOther},
   pro={'x-contractor-key':keyPro},rival={'x-contractor-key':keyRival},
   owner={cookie:'__Host-spc2_owner='+raw,'x-spc2-session':'1'};
 async function req(path,auth,data,status=200,requestOrigin=origin){
  const res=await dotEstimateFeedbackApi(new Request(origin+prefix+path,{method:data?'POST':'GET',
    headers:{...auth,...(data?{origin:requestOrigin,'Content-Type':'application/json'}:{})},body:data?JSON.stringify(data):undefined}),env);
  const out=await res.json();
  assert.equal(res.status,status,JSON.stringify(out));
  assert.equal(res.headers.get('cache-control'),'private, no-store');
  assert.doesNotMatch(JSON.stringify(out),/Hidden Fixture Name|hidden@example\.test|private@example\.test/);
  return out;
 }
 const select=()=>conn.prepare('INSERT INTO dot_contractor_selections VALUES(?,?,?)').run(job,first,now);
 return {env,conn,customer,other,pro,rival,owner,job,first,second,req,select};
}
const feedback=(kind,body)=>({kind,body,requestId:id()});

test('only scoped parties receive feedback; only public preset exchanges before selection',async t=>{
 const {customer,other,pro,rival,first,second,req,select}=await setup(t);
 const comment=feedback('comment','Could you leave the shelf brackets in place?');
 await req(first,customer,comment,201);
 await req(first,pro,feedback('comment','I expect to keep both existing brackets.'),201);
 const clar={kind:'clarification',code:'scope',requestId:id()};
 await req(first,customer,{...clar,body:'arbitrary comment'},400);
 const safe=await req(first,customer,clar,201);
 assert.equal(safe.entry.kind,'clarification');
 assert.equal(safe.entry.reviewState,null);
 assert.equal((await req(first,customer)).entries.length,2);
 const visible=await req(first,pro);
 assert.equal(visible.selected,false);
 assert.equal(visible.entries.length,2);
 assert.ok(!visible.entries.some(v=>v.body===comment.body));
 await req(first,other,null,404);
 await req(first,rival,null,404);
 await req(first,{...pro,...customer},null,404);
 assert.deepEqual((await req(second,rival)).entries,[]);
 select();
 const opened=await req(first,pro);
 assert.equal(opened.selected,true);
 assert.ok(opened.entries.some(v=>v.body===comment.body));
 assert.deepEqual((await req(second,rival)).entries,[]);
});
test('complaints are author and owner only, owner transitions are append-only',async t=>{
 const {env,conn,customer,pro,owner,first,job,req,select}=await setup(t);
 select();
 const data=feedback('complaint','The proposed scope omitted the agreed protection work.');
 const {entry}=await req(first,customer,data,201);
 assert.deepEqual((await req(first,customer,data)).entry,entry);
 await req(first,customer,{...data,body:'A different complaint.'},409);
 assert.equal((await req(first,pro)).entries.length,0);
 assert.equal((await req(first,customer)).entries[0].reviewState,'open');
 await req('owner',pro,null,401);
 const {complaints}=await req('owner',owner);
 assert.equal(complaints.length,1);
 assert.equal(complaints[0].jobId,job);
 assert.deepEqual(await getDotEstimateFeedbackSummary(env),{open:1,reviewed:0,resolved:0});
 await req('owner/'+entry.id,owner,{state:'resolved'},409);
 await req('owner/'+entry.id,owner,{state:'reviewed'});
 await req('owner/'+entry.id,owner,{state:'reviewed'});
 assert.deepEqual(await getDotEstimateFeedbackSummary(env),{open:0,reviewed:1,resolved:0});
 assert.equal((await req('owner/'+entry.id,owner,{state:'resolved'})).reviewState,'resolved');
 assert.equal((await req('owner/'+entry.id,owner,{state:'reviewed'})).reviewState,'resolved');
 assert.equal((await req(first,customer)).entries[0].reviewState,'resolved');
 assert.equal((await req(first,pro)).entries.length,0);
 assert.equal(conn.prepare('SELECT COUNT(*) AS n FROM dot_estimate_feedback_review_events').get().n,2);
 assert.throws(()=>conn.exec('DELETE FROM dot_estimate_feedback_review_events'),/append-only/);
 assert.throws(()=>conn.exec("UPDATE dot_estimate_feedback SET body='changed'"),/append-only/);
});
test('contact scanner, origin guard and disabled flag fail closed',async t=>{
 const {env,customer,first,req}=await setup(t);
 for(const body of ['Call me on 909-555-0080','Mail fixture @ example.test','Meet at 711 Alta Mesa Drive','See https://example.test/about'])
   await req(first,customer,feedback('complaint',body),400);
 await req(first,customer,feedback('comment','Different origin'),403,'https://cross-site.invalid');
 env.DOT_ESTIMATE_FEEDBACK='0';
 await req(first,customer,null,503);
 assert.equal(await getDotEstimateFeedbackSummary(env),null);
});

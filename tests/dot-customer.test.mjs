import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { dotCustomerApi,authorizeDotCustomerPosting,prepareDotCustomerJobLink,classifyDotCustomerPosting,hasDotPrivateContact } from '../cloudflare/dot-customer.mjs';

const workerJobSQL=await readFile(new URL('../cloudflare/schema.sql',import.meta.url),'utf8');
const accountsSQL=await readFile(new URL('../cloudflare/dot-customer.sql',import.meta.url),'utf8');
const envKey='ef'.repeat(32); // Synthetic, offline fixture only.
const setup=()=>{
 const conn=new DatabaseSync(':memory:');conn.exec(workerJobSQL);conn.exec(accountsSQL);
 const DB={
  prepare(sql){return {bind(...values){const stmt=conn.prepare(sql);return {
   run:async()=>stmt.run(...values),first:async()=>stmt.get(...values),all:async()=>({results:stmt.all(...values)})};}};},
  async batch(list){conn.exec('BEGIN');try{for(const q of list)await q.run();conn.exec('COMMIT');}catch(e){conn.exec('ROLLBACK');throw e;}}
 };
 return {conn,env:{DB,DOT_CUSTOMER_JOB_KEY_SECRET:envKey}};
};
const p=(industry='construction',laborCents=20000,jobComplexity='basic',materialsSource='customer')=>({industry,laborCents,jobComplexity,materialsSource});
test('posting policy uses integer cents, exact inclusive cap, basic scope, and materials source',()=>{
 for(const division of ['construction','automotive']){
  assert.equal(classifyDotCustomerPosting(p(division,'20000')),'free');
  assert.equal(classifyDotCustomerPosting(p(division,20001)),'paid');
  assert.equal(classifyDotCustomerPosting(p(division,0,'non-basic','customer')),'paid');
  assert.equal(classifyDotCustomerPosting(p(division,1,'basic','professional')),'paid');
  assert.equal(classifyDotCustomerPosting(p(division,1,'basic','none')),'free');
  assert.equal(classifyDotCustomerPosting(p(division,-1)),'review');
  assert.equal(classifyDotCustomerPosting(p(division,20.5)),'review');
  assert.equal(classifyDotCustomerPosting(p(division,20000,'unknown','none')),'review');
  assert.equal(classifyDotCustomerPosting(p(division,0,'basic','unknown')),'review');
 }
 assert.equal(classifyDotCustomerPosting(p('bids')),'unsupported');
 assert.equal(hasDotPrivateContact({description:'We need 2 x 4 inch cabinet handles.'}),false);
 for(const address of ['Use me@sample.test', 'Phone 909-242-1234','Head to 512 North Main Street']){
  assert.equal(hasDotPrivateContact({description:address}),true,address);
 }
});
test('HTTP registration, eligibility, atomic encryption/linkage and private dashboard isolation',async(t)=>{
 const {conn,env}=setup();t.after(()=>conn.close());
 const accountID=key=>conn.prepare("SELECT id FROM spc2_customer_accounts WHERE key_hash=?").get(key)?.id;
 let origin; const active=new Set();
 const http=createServer(async(req,res)=>{
  try{
   const isPost=req.method==='POST';
   const body=isPost?Buffer.concat(await Array.fromAsync(req)):undefined;
   const request=new Request(origin+req.url,{method:req.method,headers:req.headers,body});
   let response=await dotCustomerApi(request,env);
   if(!response&&req.url==='/fixture/job'&&isPost){
    const data=await request.json();
    const gate=await authorizeDotCustomerPosting({request,env,data,fields:data,resolveMembership:async({accountId})=>active.has(accountId)});
    if(gate.response)response=gate.response;
    else{
     const jobId=crypto.randomUUID(),customerKey='10'.repeat(32),now=new Date().toISOString();
     const job=env.DB.prepare('INSERT INTO spc2_jobs(id,industry,title,description,category,city,customer_private,customer_key_hash,bid_limit,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').bind(jobId,data.industry,data.title,data.description,'fixture','Fontana',JSON.stringify({email:data.email}),'h',3,'open',now,now);
     const link=await prepareDotCustomerJobLink({env,account:gate.account,jobId,customerKey,now});
     await env.DB.batch([job,link]);
     response=Response.json({jobId}, {status:201});
    }
   }
   response??=new Response(null,{status:404});
   res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
  }catch{res.writeHead(500);res.end();}
 });
 await new Promise(r=>http.listen(0,'127.0.0.1',r));origin='http://127.0.0.1:'+http.address().port;
 t.after(()=>{http.closeAllConnections();http.close();});
 const call=(route,method='GET',body,key,allowedOrigin=origin)=>fetch(origin+route,{method,body:body===undefined?undefined:JSON.stringify(body),headers:{...(method==='POST'?{'content-type':'application/json',origin:allowedOrigin}:{}),...(key?{'x-customer-account':key}:{})}});
 const register=async(name)=>{const r=await call('/api/customer/account','POST',{name});assert.equal(r.status,201);assert.equal(r.headers.get('cache-control'),'private, no-store');return (await r.json()).key;};
 assert.equal((await call('/api/customer/account','POST',{name:'Not allowed'},null,'https://outside.example')).status,403);
 assert.equal((await call('/api/customer/account','POST',{name:'x'})).status,400);
 const ownerKey=await register('Synthetic Customer'),otherKey=await register('Different Customer');
 assert.match(ownerKey,/^[a-f0-9]{64}$/);
 const digest=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(ownerKey))).toString('hex');
 const id=accountID(digest);
 assert.ok(id);assert.equal(accountID(ownerKey),undefined);
 assert.equal((await call('/api/customer/account')).status,401);
 const data={...p(),title:'Fence slat repair',description:'Replace two damaged wood slats.',city:'Fontana',email:'owner@sample.test'};
 assert.equal((await call('/fixture/job','POST',data)).status,401);
 assert.equal((await call('/fixture/job','POST',{...data,laborCents:''},ownerKey)).status,422);
 assert.equal((await call('/fixture/job','POST',{...data,description:'Contact owner@sample.test'},ownerKey)).status,422);
 assert.equal((await call('/fixture/job','POST',{...data,laborCents:20001,paymentVerified:true,isMember:true},ownerKey)).status,402);
 assert.equal((await call('/fixture/job','POST',{...data,materialsSource:'professional'},ownerKey)).status,402);
 assert.equal(conn.prepare('SELECT COUNT(*) AS n FROM spc2_jobs').get().n,0);
 const free=await call('/fixture/job','POST',data,ownerKey);assert.equal(free.status,201);
 const {jobId}=await free.json();
 const record=conn.prepare('SELECT * FROM spc2_customer_account_jobs WHERE job_id=?').get(jobId);
 assert.equal(record.customer_id,id);assert.notEqual(record.encrypted_job_key,'10'.repeat(32));assert.ok(record.nonce);
 const dto=await (await call('/api/customer/account','GET',undefined,ownerKey)).json();
 assert.deepEqual(dto.jobs,[{id:jobId,title:data.title,industry:'construction',status:'open',key:'10'.repeat(32)}]);
 assert.equal(JSON.stringify(dto).includes(data.email),false);
 assert.deepEqual((await (await call('/api/customer/account','GET',undefined,otherKey)).json()).jobs,[]);
 active.add(id);
 assert.equal((await call('/fixture/job','POST',{...data,laborCents:20001},ownerKey)).status,201);
 assert.equal((await call('/fixture/job','POST',{...data,industry:'automotive',laborCents:20001},ownerKey)).status,201);
 const acct2=conn.prepare('SELECT id FROM spc2_customer_accounts WHERE id!=?').get(id).id;
 conn.prepare('UPDATE spc2_customer_account_jobs SET customer_id=? WHERE job_id=?').run(acct2,jobId);
 assert.equal((await call('/api/customer/account','GET',undefined,otherKey)).status,503);
});

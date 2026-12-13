import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url);
const manager=(await import(process.env.WORKDESK_ENTRY??'../candidate/owner-entry.mjs')).default;
const {chromium}=require(process.env.PLAYWRIGHT_MODULE??'playwright');
const db=new DatabaseSync(':memory:');
db.exec(readFileSync(new URL('./owner-workdesk.sql',import.meta.url),'utf8'));
db.exec("CREATE TABLE login_attempts (ip TEXT PRIMARY KEY,count INT,last_at INT);CREATE TABLE records(id,kind,status,created_at,data);CREATE TABLE business_manager_reminders(id,note,due_at,completed_at);INSERT INTO business_manager_reminders VALUES('task-1','Call about photos','2026-12-14T09:00:00-08:00',NULL);");
const adapter={prepare(sql){const st=db.prepare(sql);let params=[];return {bind(...v){params=v;return this;},all:async()=>({results:st.all(...params)}),first:async()=>st.get(...params),run:async()=>({meta:st.run(...params)})};}};
let outbound=0;const env={DB:adapter,SESSION_SECRET:'isolation-fixture-secret',OWNER_PASSWORD:'isolation-fixture-password',MANAGER_PROXY_SECRET:'isolation-fixture-proxy',
 BUSINESS_MANAGER:{async fetch(req){if(req.method==='GET')return Response.json({messages:[],approvals:[],reminders:[],memory:[],calls:[]});const data=await req.json();if(data.action==='calendar') return Response.json({calendar:[{summary:'Test appointment',start:{date:'2026-12-14'}}]});outbound++;return Response.json({},503);}}};
const server=createServer(async(req,res)=>{try{
 const method=req.method;const buf=[];for await(const b of req)buf.push(b);
 const r=await manager.fetch(new Request('http://'+req.headers.host+req.url,{method,headers:req.headers,...(!['GET','HEAD'].includes(method)?{body:Buffer.concat(buf)}:{})}),env,{waitUntil(){}});
 res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));
}catch(e){console.error(e);res.writeHead(500).end();}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH??'/usr/bin/chromium',args:['--no-sandbox'],headless:true});
try {
 for(const width of [360,390,430]){
  const context=await browser.newContext({viewport:{width,height:820}});
  const page=await context.newPage();
  assert.equal((await context.request.get(origin+'/api/owner/manager/workdesk')).status(),401);
  assert.equal((await context.request.get(origin+'/owner-manager-workdesk.js')).status(),401);
  const login=await context.request.post(origin+'/api/login',{data:{password:env.OWNER_PASSWORD},headers:{Origin:origin}});
  assert.equal(login.status(),200);
  const start=await page.goto(origin+'/owner/manager');assert.equal(start.status(),200);
  const panel=page.locator('#owner-workdesk');
  await panel.locator('summary').first().click();
  await panel.getByText('Call about photos').waitFor();
  await panel.getByRole('button',{name:'Load upcoming appointments'}).click();
  await panel.getByText('Test appointment').waitFor();
  await panel.getByText('Add a request from a call').click();
  await panel.getByLabel('Customer email').fill('test'+width+'@example.test');
  await panel.getByLabel('What the customer asked for').fill('Need paint and drywall patched');
  await panel.getByRole('button',{name:'Create reply draft'}).click();
  const pending=panel.locator('article').filter({hasText:'Waiting for your review'});
  await pending.getByLabel('Subject').fill('Quote for hallway repair');
  await pending.getByRole('button',{name:'Approve as shown'}).click();
  await panel.getByText('Save your edits before approving.').waitFor();
  await pending.getByRole('button',{name:'Save changes'}).click();
  await panel.getByText('Draft changes saved.').waitFor();
  await pending.getByRole('button',{name:'Approve as shown'}).click();
  await panel.getByText('Approved. No email was sent.').waitFor();
  await panel.getByRole('heading',{name:'Quote for hallway repair'}).first().waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  const pdf=await page.evaluate(async()=>(await fetch('/owner-manager-pdf.js')).status);assert.equal(pdf,200);
  await context.close();console.log(width+'px: real owner sign-in, brief, request, edit, exact approval, PDF retained');
 }
 assert.equal(outbound,0);
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}

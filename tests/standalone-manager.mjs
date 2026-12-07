import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import worker from '../cloudflare/standalone-manager.mjs';

const origin='https://superior-business-manager.superiormandr.workers.dev';
const request=(path,init)=>new Request(origin+path,init);
const html=await readFile(new URL('../public/manager-workspace.html',import.meta.url),'utf8');

test('standalone install and shared views do not expose Personal or customer access',async()=>{
  let hit=0;
  const env={PROCONNECT:{async fetch(req){
    hit++;
    assert.equal(new URL(req.url).pathname,'/opportunity/manager');
    return new Response(html,{headers:{'content-type':'text/html'}});
  }}};
  const front=await worker.fetch(request('/'),env);
  assert.equal(front.status,200);
  const body=await front.text();
  assert.match(body,/Private ProConnect workspace/);
  assert.match(body,/<details hidden><summary>Contractor membership access/);
  const draft=await (await worker.fetch(request('/standalone-manager.js'),env)).text();
  assert.doesNotThrow(()=>new Function(draft));
  const manifest=await (await worker.fetch(request('/manager.webmanifest'),env)).json();
  assert.equal(manifest.start_url,'/');
  assert.equal(manifest.shortcuts[0].url,'/?view=talk');
  for (const p of ['/api/manager/personal','/api/manager/members/whatever/chat','/api/jobs','/api/payments']) {
    assert.equal((await worker.fetch(request(p),env)).status,404);
  }
  assert.equal(hit,1);
});

test('same-origin owner login and sessions are forwarded; foreign writes and outbound actions are blocked',async()=>{
  const paths=[];
  const env={PROCONNECT:{async fetch(req){
    const url=new URL(req.url);
    assert.equal(url.origin,origin);
    assert.equal(req.headers.get('origin'),origin);
    paths.push(url.pathname);
    if(url.pathname.endsWith('/login'))return new Response('{}',{headers:{'set-cookie':'__Host-spc2_owner=test; Path=/; Secure; HttpOnly; SameSite=Strict'}});
    assert.deepEqual(await req.json(),{action:'web-search',prompt:'Fontana public records'});
    return Response.json({searchResults:[]});
  }}};
  const post=(path,body,source=origin)=>request(path,{method:'POST',headers:{origin:source,'content-type':'application/json','x-spc2-session':'1'},body:JSON.stringify(body)});
  const login=await worker.fetch(post('/api/opportunity/session/login',{}),env);
  assert.match(login.headers.get('set-cookie'),/__Host-spc2_owner/);
  assert.equal((await worker.fetch(post('/api/manager/chat',{},'https://not-this-app.test'),env)).status,403);
  assert.equal((await worker.fetch(post('/api/admin/business-manager',{action:'send'}),env)).status,403);
  assert.equal((await worker.fetch(post('/api/admin/business-manager',{action:'web-search',prompt:'Fontana public records'}),env)).status,200);
  assert.deepEqual(paths,['/api/opportunity/session/login','/api/admin/business-manager']);
});

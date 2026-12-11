import assert from 'node:assert/strict';
import {test} from 'node:test';
import {managerProConnectAction} from '../integrations/private-manager/dot-manager-proconnect.mjs';
import {patchManager, patchCommand} from '../integrations/private-manager/stage-overlays.mjs';

const secret='12'.repeat(32), id='d1000000-1111-4111-8111-000000000001', owner='command-center';
const summary={checkedAt:'2026-12-10T05:30:00Z',packageCoverage:{expectedSlots:14,identifiedSlots:9,unverifiedSlots:5},issues:[{title:'Review overdue jobs',detail:'Review due dates',count:2}]};
const setup=handler=>({DOT_MANAGER_PROCONNECT_ENABLED:'1',DOT_MANAGER_ADMIN_SECRET:secret,PROCONNECT_ADMIN:{fetch:handler}});

test('bridge enforces enabled binding, exact payload and existing owner-proxy source',async()=>{
 let calls=0;
 const env=setup(async()=>{calls++;return Response.json(summary);});
 assert.equal(await managerProConnectAction(env,owner,{action:'chat'}),null);
 assert.equal(await managerProConnectAction(env,owner,{action:'publish-job'}),null);
 assert.equal((await managerProConnectAction(env,'proconnect-one',{action:'proconnect-admin-overview'})).status,403);
 assert.equal((await managerProConnectAction({...env,DOT_MANAGER_PROCONNECT_ENABLED:'0'},owner,{action:'proconnect-admin-overview'})).status,503);
 assert.equal((await managerProConnectAction({...env,DOT_MANAGER_ADMIN_SECRET:''},owner,{action:'proconnect-admin-overview'})).status,503);
 assert.equal((await managerProConnectAction(env,owner,{action:'proconnect-admin-overview',url:'https://other.example'})).status,400);
 assert.equal((await managerProConnectAction(env,owner,{action:'proconnect-admin-assess',jobId:'../publish',version:1})).status,400);
 assert.equal(calls,0);
 const report=await managerProConnectAction(env,owner,{action:'proconnect-admin-overview'});
 assert.deepEqual((await report.json()).report.packageCoverage,summary.packageCoverage);
 assert.equal(calls,1);
});
test('binding receives only fixed route plus version; never forwards Owner headers or echoes upstream extra fields',async()=>{
 const env=setup(async request=>{
   assert.equal(request.url,'https://proconnect-admin.internal/api/proconnect-admin/jobs/'+id+'/assess');
   assert.equal(request.method,'POST');
   assert.equal(request.redirect,'manual');
   assert.equal(request.headers.get('authorization'),'Bearer '+secret);
   assert.equal(request.headers.get('cookie'),null);
   assert.deepEqual(await request.json(),{version:3});
   return Response.json({ok:true,job:{state:'reviewed',version:4,assessment:{decision:'free',laborCents:15000,projectCents:15000,questions:[],rationale:'Fixture'},contact:'hidden@example.test'},secret});
 });
 const response=await managerProConnectAction(env,owner,{action:'proconnect-admin-assess',jobId:id,version:3});
 const body=await response.text();
 assert.equal(response.status,200);
 assert.match(body,/"decision":"free"/);
 assert.doesNotMatch(body,/hidden@example.test|secret/);
});
test('report/queue shape and upstream failures are not passed through blindly',async()=>{
 const env=setup(async request=>new URL(request.url).pathname.endsWith('/jobs')?
  Response.json({jobs:[{id,title:'Fixture',industry:'construction',state:'pending',version:2,contact:'never shown'}]}):
  new Response('sensitive failure',{status:409}));
 const q=await managerProConnectAction(env,owner,{action:'proconnect-admin-queue'});
 assert.doesNotMatch(await q.text(),/contact|never shown/);
 const assess=await managerProConnectAction(env,owner,{action:'proconnect-admin-assess',jobId:id,version:2});
 assert.equal(assess.status,409);
 assert.doesNotMatch(await assess.text(),/sensitive failure/);
 const redirect=await managerProConnectAction(setup(async()=>Response.redirect('https://other.example',302)),owner,{action:'proconnect-admin-queue'});
 assert.equal(redirect.status,503);
});
test('overlay anchors refuse unrecognized edits and preserve the existing gate',()=>{
 assert.throws(()=>patchManager('return anything'),/Unexpected release/);
 assert.throws(()=>patchCommand('return anything'),/Unexpected release/);
 const m="if(!existingGate)return no;\n      if (data.action === 'chat') return await chat(env, source, data);";
 assert.ok(patchManager(m).indexOf('existingGate')<patchManager(m).indexOf('const proconnect'));
 const c="if(!await personalSession(request,env,ctx))return login;\nreturn new Response(request.method==='HEAD'?null:shell,{headers:{...policy,'content-type':'text/html; charset=utf-8'}});\n  if(read(request.method)&&modules[pathname]){";
 const staged=patchCommand(c);
 assert.match(staged,/if\(!await personalSession\(request,env,ctx\)\)return login/);
 assert.match(staged,/DOT_MANAGER_OPS_UI/);
 assert.match(staged,/Owner sign-in required/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {startOutlook,completeOutlook,lastOutlookMessages,disconnectOutlook,outlookMailbox} from '../public/manager-outlook.js';
const store = () => {const m=new Map();return {getItem:k=>m.get(k),setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};};
const client='10522cae-09c9-4f00-ba62-32e7528c88ef';
const callback='https://superior-proconnect-2.superiormandr.workers.dev/opportunity/manager';
async function start(storage) {
  const route=new URL(await startOutlook(client,storage));
  assert.equal(route.origin,'https://login.microsoftonline.com');
  assert.match(route.pathname,/\/consumers\/.*\/authorize/);
  assert.equal(route.searchParams.get('redirect_uri'),callback);
  assert.match(route.searchParams.get('scope'),/Mail.Read$/);
  assert.equal(route.searchParams.get('code_challenge_method'),'S256');
  return new URL(callback+'?code=fake-authorization-code&state='+route.searchParams.get('state'));
}

test('read-only consent verifies the mailbox, then reads a bounded inbox preview',async()=>{
  const storage=store(), url=await start(storage), calls=[];
  const fetch=async (url,init)=>{
    calls.push(url.href);
    if(url.pathname.endsWith('/token')){
      assert.equal(init.body.get('grant_type'),'authorization_code');
      assert.ok(init.body.get('code_verifier'));
      return Response.json({scope:'Mail.Read User.Read',access_token:'fake',expires_in:3600});
    }
    assert.equal(init.method,'GET');
    assert.equal(init.headers.authorization,'Bearer fake');
    if(url.pathname.endsWith('/me')) return Response.json({mail:outlookMailbox});
    assert.match(url.pathname,/\/mailFolders\/inbox\/messages$/);
    return Response.json({value:[{subject:'Test subject',bodyPreview:'Sample'}]});
  };
  await completeOutlook(url,client,storage,fetch);
  assert.equal((await lastOutlookMessages(fetch))[0].subject,'Test subject');
  assert.equal(calls.length,3);
  await assert.rejects(()=>completeOutlook(url,client,storage,fetch),/didn’t complete/);
  disconnectOutlook(storage);
  await assert.rejects(()=>lastOutlookMessages(fetch),/Connect/);
});

test('wrong state, different mailbox, and higher privileges are refused',async()=>{
 const storage=store(), bad=await start(storage);
 bad.searchParams.set('state','wrong');
 await assert.rejects(()=>completeOutlook(bad,client,storage,async()=>assert.fail('should not call Microsoft')),/didn’t complete/);
 const other=await start(storage);
 await assert.rejects(()=>completeOutlook(other,client,storage,async url=>url.pathname.endsWith('/token')?
   Response.json({scope:'Mail.Read User.Read',access_token:'fake'}):Response.json({mail:'superiormandr@gmail.com'})),/not the ProConnect/);
 const wide=await start(storage);
 await assert.rejects(()=>completeOutlook(wide,client,storage,async()=>Response.json({scope:'Mail.Read Mail.Send',access_token:'fake'})),/wasn’t read-only/);
});

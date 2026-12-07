const microsoft='https://login.microsoftonline.com/consumers/oauth2/v2.0/';
const graph='https://graph.microsoft.com/v1.0/';
const home='https://superior-proconnect-2.superiormandr.workers.dev';
export const outlookMailbox='superiorproconnect@outlook.com';
const scope='https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Read';
const storageKey='superior-proconnect-outlook-pkce-v1';
const guid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
let session;
const b64url=bytes=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const random=()=>b64url(crypto.getRandomValues(new Uint8Array(32)));
const sha=async value=>b64url(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))));
const callback=home+'/opportunity/manager';
const isScopeReadOnly = value => {
  if (typeof value!=='string') return false;
  const grants=value.toLowerCase().trim().split(/\s+/).map(s=>s.replace(/^https:\/\/graph\.microsoft\.com\//,''));
  return grants.includes('mail.read') && grants.every(s=>['mail.read','user.read','openid','profile','email'].includes(s));
};
const clean=(s,n)=>String(s||'').slice(0,n);

async function graphRead(path,access,transport=fetch) {
  const response=await transport(new URL(path,graph),{method:'GET',cache:'no-store',signal:AbortSignal.timeout(10000),headers:{authorization:'Bearer '+access}});
  if (!response.ok) throw new Error('Microsoft didn’t return this inbox. Reconnect ProConnect Outlook.');
  return response.json();
}

export async function startOutlook(clientId,storage=sessionStorage) {
  if (!guid.test(clientId)) throw new Error('Microsoft registration is not configured.');
  const state=random(), verifier=random();
  storage.setItem(storageKey,JSON.stringify({state,verifier,clientId,expires:Date.now()+300000}));
  const authorize=new URL('authorize',microsoft);
  authorize.search=new URLSearchParams({client_id:clientId,response_type:'code',redirect_uri:callback,
    response_mode:'query',scope,state,code_challenge:await sha(verifier),code_challenge_method:'S256',
    login_hint:outlookMailbox,prompt:'select_account'});
  return authorize.href;
}

export async function completeOutlook(url,clientId,storage=sessionStorage,transport=fetch) {
  const raw=storage.getItem(storageKey);
  storage.removeItem(storageKey);
  let attempt; try { attempt=JSON.parse(raw); } catch {}
  const code=url.searchParams.get('code');
  if (!attempt || attempt.clientId!==clientId || !guid.test(clientId) || !Number.isFinite(attempt.expires) ||
      attempt.expires<Date.now() || !attempt.state || !attempt.verifier || attempt.state!==url.searchParams.get('state') ||
      url.origin!==home || url.pathname!=='/opportunity/manager' || !code || code.length>4096 || url.searchParams.has('error'))
    throw new Error('Microsoft approval didn’t complete. Start again in ProConnect.');
  const response=await transport(new URL('token',microsoft),{method:'POST',cache:'no-store',signal:AbortSignal.timeout(10000),
    body:new URLSearchParams({client_id:clientId,grant_type:'authorization_code',code,redirect_uri:callback,code_verifier:attempt.verifier,scope})});
  if (!response.ok) throw new Error('Microsoft didn’t approve the read-only connection.');
  const granted=await response.json();
  if (typeof granted.access_token!=='string'||!isScopeReadOnly(granted.scope))
    throw new Error('The Outlook permission wasn’t read-only. Nothing connected.');
  const result=await graphRead('me?$select=mail,userPrincipalName',granted.access_token,transport);
  if (![result.mail,result.userPrincipalName].some(v=>String(v||'').trim().toLowerCase()===outlookMailbox))
    throw new Error('That’s not the ProConnect Outlook account. No mailbox was opened.');
  session={access:granted.access_token,expires:Date.now()+Math.min(3600,Number(granted.expires_in)||300)*1000};
}

export function disconnectOutlook(storage=sessionStorage) {
  session=undefined;
  try { storage.removeItem(storageKey); } catch {}
}

export const outlookConnected=()=>Boolean(session && Date.now()<session.expires);

export async function lastOutlookMessages(transport=fetch) {
  if (!session || Date.now()>=session.expires) throw new Error('Connect ProConnect Outlook to read this inbox.');
  const path='me/mailFolders/inbox/messages?'+new URLSearchParams({
    '$select':'subject,from,receivedDateTime,bodyPreview,isRead',
    '$top':'10','$orderby':'receivedDateTime desc'});
  const output=await graphRead(path,session.access,transport);
  return (Array.isArray(output.value)?output.value:[]).slice(0,10).map(row=>({
    subject:clean(row.subject,240),from:clean(row.from?.emailAddress?.name,150),
    address:clean(row.from?.emailAddress?.address,254),date:clean(row.receivedDateTime,40),
    preview:clean(row.bodyPreview,420),unread:row.isRead===false
  }));
}

export function hasOutlookCallback(url,storage=sessionStorage){
  return (url.searchParams.has('code')||url.searchParams.has('error')) && !!storage.getItem(storageKey);
}

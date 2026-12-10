import {sessionAuthorized} from './opportunity.mjs';
import {hasDotPrivateContact} from './dot-customer.mjs';

const prefix='/api/dot/service-purchasers';
const labels=Object.freeze({
 'bids-monitor':'bids','bids-managed':'bids','bids-executive':'bids','business-management-premium':'business-management'
});
const roleFor=packageKey=>typeof packageKey==='string'&&Object.hasOwn(labels,packageKey)?labels[packageKey]:null;
const secretHeader='x-service-purchaser-key';
const secretFormat=/^[a-f0-9]{64}$/;
const idFormat=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const headers={'cache-control':'private, no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'};
const json=(value,status=200)=>Response.json(value,{status,headers});
const fail=(error,status=400)=>json({error},status);
const row=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const maxAge=24*60*60*1000;
const cols='id,role,package_key,business,requested_scope,state,version,invited_at,expires_at,changed_at';
const hex=bytes=>Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('');
const digest=async raw=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw))));
const version=v=>Number.isSafeInteger(v)&&v>=1;
const safe=(value,min,max)=>{
 if(typeof value!=='string'||value.length>max) return null;
 const text=value.normalize('NFKC').trim();
 if(text.length<min||text.length>max||/\p{Cf}|https?:|www\./iu.test(text)
   ||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text)||hasDotPrivateContact({description:text})) return null;
 return text;
};
const exactKeys=(input,keys)=>Object.keys(input).length===keys.length&&keys.every(k=>Object.hasOwn(input,k));
const project=r=>r&&({id:r.id,role:r.role,packageKey:r.package_key,business:r.business,requestedScope:r.requested_scope,
 state:r.state,version:r.version,invitedAt:r.invited_at,expiresAt:r.expires_at,changedAt:r.changed_at});
const readIdentity=async(request,db)=>{
 const raw=request.headers.get(secretHeader)||'';
 if(!secretFormat.test(raw))return null;
 const hash=await digest(raw);
 const account=await row(db,'SELECT '+cols+' FROM dot_service_purchasers WHERE key_hash=?',hash);
 return account?{account,hash}:null;
};
async function body(request,url){
 if(request.headers.get('origin')!==url.origin||!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||''))
   return {response:fail('Open the secure ProConnect workspace.',403)};
 const reader=request.body?.getReader();
 if(!reader)return {response:fail('Request body required.')};
 try {
  let n=0,buffer=''; const decode=new TextDecoder('utf-8',{fatal:true});
  for(;;){const {done,value}=await reader.read();if(done)break;n+=value.length;
   if(n>5000){await reader.cancel();return {response:fail('Request is too large.',413)};}
   buffer+=decode.decode(value,{stream:true});
  }
  const data=JSON.parse(buffer+decode.decode());
  if(!data||typeof data!=='object'||Array.isArray(data))throw Error('Invalid');
  return {data};
 }catch{return {response:fail('Invalid request body.')};}
}

export async function resolveDotServicePurchaser({request,env,packageKey}={}){
 // Internal identity eligibility only. Never treat this as verified payment,
 // approval to create an external charge, or service access.
 const role=roleFor(packageKey);
 if(!role||env?.DOT_SERVICE_PURCHASER_IDENTITY!=='1'||!request||!env.DB||request.method!=='POST'||
   request.headers.get('origin')!==new URL(request.url).origin)return null;
 const auth=await readIdentity(request,env.DB);
 const a=auth?.account;
 return a?.state==='approved'&&a.role===role&&a.package_key===packageKey ?
  {subjectId:a.id,subjectRole:role,packageKey} : null;
}
async function self(request,env,url){
 const auth=await readIdentity(request,env.DB);
 if(!auth||auth.account.state==='revoked'||auth.account.state==='invited'&&auth.account.expires_at<=Date.now())
  return fail('Valid purchaser access key required.',401);
 if(request.method==='GET')return json({purchaser:project(auth.account)});
 if(request.method!=='POST')return fail('Method not allowed.',405);
 const parsed=await body(request,url);if(parsed.response)return parsed.response;
 const data=parsed.data;
 const note=safe(data.requestedScope,5,1000);
 if(!exactKeys(data,['requestedScope','version'])||!note||!version(data.version))
   return fail('Enter a short request without private contact details.');
 if(auth.account.state==='submitted'&&auth.account.requested_scope===note)return json({purchaser:project(auth.account)});
 if(auth.account.state!=='invited'||auth.account.version!==data.version)return fail('The invitation changed. Refresh before submitting.',409);
 const now=Date.now();
 const updated=await row(env.DB,`UPDATE dot_service_purchasers SET requested_scope=?,state='submitted',version=version+1,changed_at=?
  WHERE id=? AND key_hash=? AND state='invited' AND version=? AND expires_at>? RETURNING ${cols}`,
  note,now,auth.account.id,auth.hash,data.version,now);
 return updated?json({purchaser:project(updated)},201):fail('The invitation changed. Refresh before submitting.',409);
}
async function owner(request,env,url,id){
 if(!await sessionAuthorized(request,env))return fail('Owner access required.',401);
 if(request.method==='GET'){
  if(id){const item=await row(env.DB,'SELECT '+cols+' FROM dot_service_purchasers WHERE id=?',id);return item?json({purchaser:project(item)}):fail('Purchaser not found.',404);}
  const rows=await env.DB.prepare('SELECT '+cols+" FROM dot_service_purchasers ORDER BY CASE WHEN state='submitted' THEN 0 ELSE 1 END,changed_at DESC,id DESC LIMIT 100").all();
  return json({purchasers:(rows.results||[]).map(project)});
 }
 if((!id&&request.method!=='POST')||(id&&request.method!=='PATCH'))return fail('Method not allowed.',405);
 const parsed=await body(request,url);if(parsed.response)return parsed.response;
 const data=parsed.data, now=Date.now();
 if(!id){
   const role=roleFor(data.packageKey),business=safe(data.business,2,120);
   if(!role||!business||!idFormat.test(data.requestId||'')||!exactKeys(data,['packageKey','business','requestId']))return fail('Select one existing package and enter the business name.');
   const accessKey=hex(crypto.getRandomValues(new Uint8Array(32))), purchaserId=data.requestId;
   const item=await row(env.DB,`INSERT INTO dot_service_purchasers(id,key_hash,role,package_key,business,state,invited_at,expires_at,changed_at)
    VALUES(?,?,?,?,?,'invited',?,?,?) ON CONFLICT(id) DO NOTHING RETURNING ${cols}`,purchaserId,await digest(accessKey),role,data.packageKey,business,now,now+maxAge,now);
   if(!item)return fail('An invitation already uses this request. Read its status, or revoke and create a new invitation if the access key was lost.',409);
   return json({purchaser:project(item),accessKey},201);
 }
 if(!exactKeys(data,['state','version'])||!version(data.version)||!['approved','rejected','revoked'].includes(data.state))
  return fail('Use an allowed review decision and the current version.');
 const states=data.state==='revoked'?"('invited','submitted','approved')":"('submitted')";
 const item=await row(env.DB,`UPDATE dot_service_purchasers SET state=?,version=version+1,changed_at=?
  WHERE id=? AND version=? AND state IN ${states} RETURNING ${cols}`,data.state,now,id,data.version);
 return item?json({purchaser:project(item)}):fail('The purchaser changed or is not awaiting this decision. Refresh first.',409);
}
export async function dotServicePurchaserApi(request,env,url=new URL(request.url)){
 if(url.pathname!==prefix&&!url.pathname.startsWith(prefix+'/'))return null;
 if(env.DOT_SERVICE_PURCHASER_IDENTITY!=='1'||!env.DB)return fail('Purchaser identity is unavailable.',503);
 const path=url.pathname.slice(prefix.length);
 try {
  if(path==='/self')return await self(request,env,url);
  if(path==='/owner')return await owner(request,env,url,null);
  if(path.startsWith('/owner/')&&idFormat.test(path.slice(7)))return await owner(request,env,url,path.slice(7));
  return fail('Not found.',404);
 }catch{return fail('Purchaser identity is temporarily unavailable. No service has been activated.',503);}
}

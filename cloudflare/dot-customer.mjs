// Customer portal key authentication and pre-post policy. No billing calls or changes.
const KEY=/^[a-f0-9]{64}$/;
const INDUSTRIES=new Set(['construction','automotive']);
const hex=b=>Array.from(b,n=>n.toString(16).padStart(2,'0')).join('');
const sha=async str=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(str))));
const rnd=n=>crypto.getRandomValues(new Uint8Array(n));
const b64=b=>btoa(String.fromCharCode(...b));
const un64=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0));
const headers={'cache-control':'private, no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'};
export const dotCustomerResponse=(body,status=200)=>Response.json(body,{status,headers});
const failure=(error,status=400,code='invalid_request')=>dotCustomerResponse({error,code},status);
const prep=(env,s,...p)=>env.DB.prepare(s).bind(...p);
const subtle=crypto.subtle;
async function vault(env) {
 const secret=env.DOT_CUSTOMER_JOB_KEY_SECRET;
 if(typeof secret!=='string'||!KEY.test(secret))throw Error('Customer key encryption not configured');
 return subtle.importKey('raw',Uint8Array.from(secret.match(/../g),v=>parseInt(v,16)),{name:'AES-GCM'},false,['encrypt','decrypt']);
}
const binding=(account,job)=>new TextEncoder().encode(JSON.stringify(['spc2-customer-job-key-v1',account,job]));
async function bodyJSON(request){
 if(!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))throw Error('JSON required');
 if(Number(request.headers.get('content-length')||0)>4096)throw Error('Body too long');
 const reader=request.body?.getReader(); if(!reader)throw Error('Body missing');
 const decoder=new TextDecoder('utf-8',{fatal:true});let size=0,body='';
 for(;;){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;
  if(size>4096){await reader.cancel();throw Error('Body too long');}body+=decoder.decode(value,{stream:true});}
 return JSON.parse(body+decoder.decode());
}
export async function lookupDotCustomer(request,env){
 const key=request.headers.get('x-customer-account');
 if(!key||!KEY.test(key))return null;
 return (await prep(env,'SELECT id,name FROM spc2_customer_accounts WHERE key_hash=? LIMIT 1',await sha(key)).first())??null;
}
export async function dotCustomerApi(request,env,url=new URL(request.url)){
 if(url.pathname!=='/api/customer/account')return null;
 if(!['GET','POST'].includes(request.method))return failure('Method unavailable.',405,'method_not_allowed');
 try{
  if(request.method==='POST'){
   if(request.headers.get('origin')!==url.origin)return failure('Open the customer portal to create an account.',403,'origin_required');
   let body;try{body=await bodyJSON(request);}catch{return failure('Invalid customer registration.');}
   const name=typeof body?.name==='string'?body.name.trim():'';
   if(name.length<2||name.length>100||/[\u0000-\u001f\u007f]/u.test(name))return failure('Enter a valid name between 2 and 100 characters.');
   // Avoid creating an account that cannot securely reopen a job after the post.
   await vault(env);
   const key=hex(rnd(32));
   await prep(env,'INSERT INTO spc2_customer_accounts(id,name,key_hash,created_at) VALUES (?,?,?,?)',
    crypto.randomUUID(),name,await sha(key),new Date().toISOString()).run();
   return dotCustomerResponse({key},201);
  }
  const account=await lookupDotCustomer(request,env);
  if(!account)return failure('Enter your private customer access key.',401,'customer_key_required');
  const {results}=await prep(env,`SELECT j.id,j.title,j.industry,j.status,a.encrypted_job_key,a.nonce
    FROM spc2_customer_account_jobs a JOIN spc2_jobs j ON j.id=a.job_id
    WHERE a.customer_id=? ORDER BY a.created_at DESC,j.id DESC LIMIT 100`,account.id).all();
  const secret=results.length?await vault(env):null;
  const jobs=await Promise.all(results.map(async j=>{
   const decoded=await subtle.decrypt({name:'AES-GCM',iv:un64(j.nonce),additionalData:binding(account.id,j.id)},secret,un64(j.encrypted_job_key));
   const key=new TextDecoder().decode(decoded);if(!KEY.test(key))throw Error('Invalid stored key');
   return {id:j.id,title:j.title,industry:j.industry,status:j.status,key};
  }));
  return dotCustomerResponse({name:account.name,jobs});
 }catch{return failure('Customer workspace temporarily unavailable. Please retry.',503,'customer_workspace_unavailable');}
}
export async function prepareDotCustomerJobLink({env,account,jobId,customerKey,now}){
 if(!account?.id||!KEY.test(customerKey))throw Error('Invalid account link');
 const secret=await vault(env),nonce=rnd(12);
 const encrypted=await subtle.encrypt({name:'AES-GCM',iv:nonce,additionalData:binding(account.id,jobId)},secret,new TextEncoder().encode(customerKey));
 return prep(env,'INSERT INTO spc2_customer_account_jobs(customer_id,job_id,encrypted_job_key,nonce,created_at) VALUES (?,?,?,?,?)',account.id,jobId,b64(new Uint8Array(encrypted)),b64(nonce),now);
}
export function classifyDotCustomerPosting({industry,laborCents,jobComplexity,materialsSource}={}){
 if(!INDUSTRIES.has(industry))return 'unsupported';
 if(typeof laborCents==='string'&&/^(?:0|[1-9][0-9]{0,11})$/.test(laborCents))laborCents=Number(laborCents);
 const amountOK=Number.isSafeInteger(laborCents)&&laborCents>=0;
 if(!amountOK||!['basic','non-basic'].includes(jobComplexity)||!['customer','professional','none'].includes(materialsSource))return 'review';
 return laborCents<=20_000&&jobComplexity==='basic'&&materialsSource!=='professional'?'free':'paid';
}
function normalized(content){return String(content??'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();}
const phoneDigits=s=>String(s??'').replace(/\D/g,'');
export function hasDotPrivateContact(fields={}){
 const summaries=['title','description','category','city'].map(k=>String(fields[k]??'').normalize('NFKC'));
 const candidates=summaries.join('\n');
 if(/[\w.+%-]+@[\w.-]+\.[a-z]{2,}/i.test(candidates))return true;
 if(/(?:^|[^\d])(?:\+?1[ .-]?)?(?:\([2-9]\d{2}\)|[2-9]\d{2})[ .-]?\d{3}[ .-]?\d{4}(?!\d)/m.test(candidates))return true;
 if(/\b\d{1,6}\s+(?:[a-z0-9.]+\s+){1,6}(?:street|st|avenue|ave|road|rd|drive|dr|boulevard|blvd|lane|ln|court|ct|way|place|pl|circle|cir|trail|trl)\b/i.test(candidates))return true;
 const summary=normalized(candidates),address=normalized(fields.address),name=normalized(fields.name),phone=phoneDigits(fields.phone);
 if(address.length>=5&&(' '+summary+' ').includes(' '+address+' '))return true;
 if(name.includes(' ')&&name.length>=5&&(' '+summary+' ').includes(' '+name+' '))return true;
 if(phone.length>=7&&summaries.some(s=>phoneDigits(s).includes(phone)))return true;
 return false; // Defense in depth, not a guarantee of de-identification for arbitrary prose.
}
// Use an authoritative server-only entitlement adapter. Never accept membership in a request body.
export async function authorizeDotCustomerPosting({request,env,data,fields={},resolveMembership}){
 try{
  if(request.headers.get('origin')!==new URL(request.url).origin)return {response:failure('Open the customer portal to post a job.',403,'origin_required')};
  const account=await lookupDotCustomer(request,env);
  if(!account)return {response:failure('Sign in to your private customer account first.',401,'customer_key_required')};
  const decision=classifyDotCustomerPosting({industry:fields.industry,laborCents:data?.laborCents,jobComplexity:data?.jobComplexity,materialsSource:data?.materialsSource});
  if(decision==='unsupported')return {response:failure('Choose Construction or Automotive only.',400,'unsupported_industry')};
  if(hasDotPrivateContact(fields))return {response:failure('Remove names, direct contact details and street addresses from public job fields.',422,'private_contact_in_summary')};
  if(decision==='review')return {response:failure('This job has not been posted. Confirm labor, scope and who supplies materials first.',422,'eligibility_review_required')};
  if(decision==='paid'&&(typeof resolveMembership!=='function'||await resolveMembership({accountId:account.id,industry:fields.industry,now:new Date()})!==true))
   return {response:failure('A verified customer membership is needed. One membership covers Construction and Automotive. This job has not been posted.',402,'customer_membership_required')};
  // Fail before any job writes if the secure dashboard linkage is unavailable.
  await vault(env);
  return {account,eligibility:decision};
 }catch{return {response:failure('Customer eligibility could not be checked. This job has not been posted.',503,'eligibility_unavailable')};}
}

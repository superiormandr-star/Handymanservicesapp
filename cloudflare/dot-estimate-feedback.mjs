import {sessionAuthorized} from './opportunity.mjs';
import {hasDotPrivateContact} from './dot-customer.mjs';
const PREFIX='/api/dot/estimate-feedback';
const ID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const KEY=/^[a-f0-9]{64}$/;
const headers={'cache-control':'private, no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'};
const response=(data,status=200)=>Response.json(data,{status,headers});
const fail=(error,status)=>response({error},status);
const prep=(db,sql,...params)=>db.prepare(sql).bind(...params);
const date=()=>new Date().toISOString();
const clarifications=Object.freeze({scope:'Please clarify what is included in this estimate.',timing:'Please clarify the expected start date and duration.',materials:'Please clarify who supplies the materials.'});
const siteB={name:"dot_estimate_feedback",reviews:"dot_estimate_feedback_review_events",source:"dot_contractor_estimates"};
const division={name:"dot_division_estimate_feedback",reviews:"dot_division_estimate_feedback_review_events",source:"spc2_bids"};
const projectState=(store)=>`CASE WHEN f.kind<>'complaint' THEN NULL
 WHEN EXISTS(SELECT 1 FROM ${store.reviews} r WHERE r.feedback_id=f.id AND r.state='resolved') THEN 'resolved'
 WHEN EXISTS(SELECT 1 FROM ${store.reviews} r WHERE r.feedback_id=f.id AND r.state='reviewed') THEN 'reviewed'
 ELSE 'open' END`;
const project=(r)=>({id:r.id,kind:r.kind,role:r.role,body:r.body,createdAt:r.created_at,reviewState:r.review_state});
const hash=async value=> Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),byte=>byte.toString(16).padStart(2,'0')).join('');
async function readPost(request,url) {
 if(request.headers.get('origin')!==url.origin || !/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||''))
  return {error:fail('Open this form on Superior ProConnect.',403)};
 if(!request.body || Number(request.headers.get('content-length')||0)>6000) return {error:fail('Invalid feedback request.',400)};
 const reader=request.body.getReader(), decoder=new TextDecoder('utf-8',{fatal:true});
 try {
  let size=0,text='';
  for(;;){
   const {done,value}=await reader.read();
   if(done)break;
   size+=value.length;
   if(size>6000){await reader.cancel();return {error:fail('Invalid feedback request.',400)};}
   text+=decoder.decode(value,{stream:true});
  }
  const data=JSON.parse(text+decoder.decode());
  return data && typeof data==='object' && !Array.isArray(data) ? {data} : {error:fail('Invalid feedback request.',400)};
 }catch{return {error:fail('Invalid feedback request.',400)};}
}
const safeBody=value=>{
 if(typeof value!=='string')return '';
 const body=value.normalize('NFKC').trim();
 if(body.length<3 || body.length>1000 || /[\p{Cc}\p{Cf}]/u.test(body.replaceAll('\n','').replaceAll('\r','').replaceAll('\t','')))return '';
 if(hasDotPrivateContact({description:body}) || /(?:https?:|www\.|[A-Z0-9_.%+-]+\s*@\s*[A-Z0-9_.-]+|(?:\d[\s().-]*){7,})/iu.test(body))return '';
 return body;
};
async function participant(db,request,id){
 const customer=request.headers.get('x-customer-key');
 const contractor=request.headers.get('x-contractor-key');
 if(Boolean(customer)===Boolean(contractor))return null;
 const key=customer||contractor;
 if(!KEY.test(key))return null;
 const role=customer?'customer':'contractor';
 const clause=customer?'j.customer_key_hash=?':'p.key_hash=?';
 const info=await prep(db,`SELECT q.id, EXISTS(SELECT 1 FROM dot_contractor_selections s WHERE s.job_id=q.job_id AND s.estimate_id=q.id) AS selected
 FROM dot_contractor_estimates q JOIN spc2_jobs j ON j.id=q.job_id
 JOIN dot_contractor_profiles p ON p.id=q.contractor_id WHERE q.id=? AND j.industry='construction' AND ${clause}`,id,await hash(key)).first();
 return info?{role,selected:Boolean(info.selected)}:null;
}
const divisionScope = `q.status IN ('verified','selected') AND q.verified_at IS NOT NULL
 AND j.industry IN ('construction','automotive') AND NOT EXISTS(SELECT 1 FROM dot_contractor_board_jobs b WHERE b.job_id=j.id)`;
const divisionSelection = `q.status='selected' AND j.status='selected' AND (SELECT COUNT(*) FROM spc2_bids s WHERE s.job_id=j.id AND s.status='selected')=1`;
async function divisionParticipant(db,request,id){
 const customer=request.headers.get('x-customer-key'),pro=request.headers.get('x-pro-token');
 if(Boolean(customer)===Boolean(pro)||!KEY.test(customer||pro||''))return null;
 const auth=customer?'j.customer_key_hash=?':'a.access_hash=?';
 const info=await prep(db,`SELECT (${divisionSelection}) AS selected FROM spc2_bids q JOIN spc2_jobs j ON j.id=q.job_id
  JOIN spc2_applications a ON a.id=q.professional_id AND a.industry=j.industry
  WHERE q.id=? AND ${auth} AND ${divisionScope}`,id,await hash(customer||pro)).first();
 return info?{role:customer?'customer':'professional',selected:Boolean(info.selected)}:null;
}
async function divisionList(request,env,jobId){
 if(request.method!=='GET')return fail('Method not allowed.',405);
 const db=env.DB, key=request.headers.get(jobId?'x-customer-key':'x-pro-token')||'';
 if(!KEY.test(key))return fail('Private access key required.',401);
 const hashed=await hash(key);
 const identity=jobId
   ? await prep(db,'SELECT id FROM spc2_jobs WHERE id=? AND customer_key_hash=?',jobId,hashed).first()
   : await prep(db,"SELECT id FROM spc2_applications WHERE access_hash=? AND industry IN ('construction','automotive')",hashed).first();
 if(!identity)return fail('Access denied.',404);
 const filter=jobId?'j.id=?':'a.id=?';
 const rows=await prep(db,`SELECT q.id,q.verified_at,j.industry,(${divisionSelection}) AS selected FROM spc2_bids q JOIN spc2_jobs j ON j.id=q.job_id
  JOIN spc2_applications a ON a.id=q.professional_id AND a.industry=j.industry
  WHERE ${filter} AND ${divisionScope} ORDER BY q.verified_at DESC,q.id DESC LIMIT 100`,identity.id).all();
 return response({estimates:(rows.results||[]).map(r=>({id:r.id,division:r.industry==='automotive'?'automotive':'site-a',
   verifiedAt:r.verified_at,selected:Boolean(r.selected)}))});
}
async function participantRoute(request,db,url,id,store){
 const access=await (store===siteB?participant:divisionParticipant)(db,request,id);
 if(!access)return fail('Estimate not found or access denied.',404);
 if(request.method==='GET'){
  const rows=await prep(db,`SELECT f.id,f.kind,f.role,f.body,f.created_at,${projectState(store)} AS review_state
    FROM ${store.name} f WHERE f.estimate_id=? AND (f.role=? OR f.kind='clarification' OR (?=1 AND f.kind='comment'))
    ORDER BY f.created_at DESC,f.id DESC LIMIT 100`,id,access.role,Number(access.selected)).all();
  return response({entries:(rows.results||[]).map(project),selected:access.selected});
 }
 if(request.method!=='POST')return fail('Method not allowed.',405);
 const {data,error}=await readPost(request,url);
 if(error)return error;
 const preset=data.kind==='clarification';
 const body=preset?(Object.hasOwn(clarifications,data.code)&&data.body===undefined?clarifications[data.code]:''):safeBody(data.body);
 if(!['comment','complaint','clarification'].includes(data.kind)||typeof data.requestId!=='string'||!ID.test(data.requestId)||!body)
  return fail(preset?'Choose one of the predefined clarification requests.':'Write 3–1,000 characters without phone numbers, email, links or street addresses.',400);
 const prior=await prep(db,`SELECT f.id,f.kind,f.role,f.body,f.created_at,${projectState(store)} AS review_state FROM ${store.name} f
   WHERE f.estimate_id=? AND f.role=? AND f.request_id=?`,id,access.role,data.requestId).first();
 if(prior)return prior.kind===data.kind&&prior.body===body ? response({entry:project(prior)}) : fail('That request was already used for different feedback.',409);
 const entryId=crypto.randomUUID(), at=date();
 const inserted=await prep(db,`INSERT INTO ${store.name}(id,estimate_id,role,kind,body,request_id,created_at)
   SELECT ?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM ${store.name} WHERE estimate_id=? AND role=?)<40
   ON CONFLICT(estimate_id,role,request_id) DO NOTHING`,
    entryId,id,access.role,data.kind,body,data.requestId,at,id,access.role).run();
 if(Number(inserted?.meta?.changes)===1)return response({entry:project({id:entryId,kind:data.kind,role:access.role,body,created_at:at,review_state:data.kind==='complaint'?'open':null})},201);
 const retry=await prep(db,`SELECT f.id,f.kind,f.role,f.body,f.created_at,${projectState(store)} AS review_state FROM ${store.name} f
   WHERE f.estimate_id=? AND f.role=? AND f.request_id=?`,id,access.role,data.requestId).first();
 if(retry&&retry.kind===data.kind&&retry.body===body)return response({entry:project(retry)});
 return fail('No more feedback can be recorded for this request.',409);
}
const enabled = (env,store) => env.DOT_ESTIMATE_FEEDBACK==='1' &&
 (store===siteB?env.DOT_CONTRACTOR_APPROVED_TERMS==='1':env.DOT_DIVISION_ESTIMATE_FEEDBACK==='1');
async function ownerRoute(request,env,url,id){
 if(!await sessionAuthorized(request,env))return fail('Owner access required.',401);
 const db=env.DB,stores=[siteB,division].filter(store=>enabled(env,store));
 if(!id && request.method==='GET'){
  const boards=await Promise.all(stores.map(async store=>{
   const rows=await prep(db,`SELECT f.id,f.kind,f.role,f.body,f.created_at,f.estimate_id,q.job_id,j.industry,${projectState(store)} AS review_state
    FROM ${store.name} f JOIN ${store.source} q ON q.id=f.estimate_id JOIN spc2_jobs j ON j.id=q.job_id
    WHERE f.kind='complaint' ORDER BY CASE review_state WHEN 'open' THEN 0 WHEN 'reviewed' THEN 1 ELSE 2 END,f.created_at DESC,f.id DESC LIMIT 100`).all();
   return (rows.results||[]).map(r=>({...project(r),estimateId:r.estimate_id,jobId:r.job_id,
    division:store===siteB?'site-b':r.industry==='automotive'?'automotive':'site-a'}));
  }));
  const order={open:0,reviewed:1,resolved:2};
  return response({complaints:boards.flat().sort((a,b)=>order[a.reviewState]-order[b.reviewState]||b.createdAt.localeCompare(a.createdAt)||b.id.localeCompare(a.id)).slice(0,100)});
 }
 if(!id||request.method!=='POST')return fail('Method not allowed.',405);
 const {data,error}=await readPost(request,url);
 if(error)return error;
 if(!['reviewed','resolved'].includes(data.state))return fail('Choose reviewed or resolved.',400);
 let store=null;
 for(const option of stores){
  if(await prep(db,`SELECT 1 AS found FROM ${option.name} WHERE id=? AND kind='complaint'`,id).first()){store=option;break;}
 }
 if(!store)return fail('Complaint not found.',404);
 const at=date();
 await prep(db,`INSERT INTO ${store.reviews}(feedback_id,state,created_at)
  SELECT ?,?,? WHERE (?='reviewed' OR EXISTS(SELECT 1 FROM ${store.reviews} WHERE feedback_id=? AND state='reviewed'))
  AND (?='resolved' OR NOT EXISTS(SELECT 1 FROM ${store.reviews} WHERE feedback_id=? AND state='resolved'))
  ON CONFLICT(feedback_id,state) DO NOTHING`,
  id,data.state,at,data.state,id,data.state,id).run();
 const rows=await prep(db,`SELECT ${projectState(store)} AS review_state FROM ${store.name} f WHERE f.id=?`,id).first();
 if(rows?.review_state==='open')return fail('Review this complaint before marking it resolved.',409);
 return response({reviewState:rows?.review_state});
}
export async function getDotEstimateFeedbackSummary(env){
 const stores=[siteB,division].filter(store=>enabled(env,store));
 if(!stores.length)return null;
 const totals={open:0,reviewed:0,resolved:0};
 for(const store of stores){
  const res=await prep(env.DB,`SELECT review_state,COUNT(*) AS n FROM (SELECT ${projectState(store)} AS review_state FROM ${store.name} f WHERE f.kind='complaint') GROUP BY review_state`).all();
  for(const r of res.results||[])totals[r.review_state]+=Number(r.n);
 }
 return totals;
}
export async function dotEstimateFeedbackApi(request,env,url=new URL(request.url)){
 if(url.pathname!==PREFIX && !url.pathname.startsWith(PREFIX+'/'))return null;
 if(!enabled(env,siteB)&&!enabled(env,division))return fail('Estimate feedback is unavailable.',503);
 const paths=url.pathname.slice(PREFIX.length+1).split('/');
 try{
  if(paths[0]==='owner'&&(paths.length===1||paths.length===2&&ID.test(paths[1])))return await ownerRoute(request,env,url,paths[1]);
  if(paths.length===1&&ID.test(paths[0])&&enabled(env,siteB))return await participantRoute(request,env.DB,url,paths[0],siteB);
  if(paths[0]==='division'&&enabled(env,division)){
   if(paths.length===2&&ID.test(paths[1]))return await participantRoute(request,env.DB,url,paths[1],division);
   if(paths.length===2&&paths[1]==='professional')return await divisionList(request,env,null);
   if(paths.length===3&&paths[1]==='customer'&&ID.test(paths[2]))return await divisionList(request,env,paths[2]);
  }
  return fail('Not found.',404);
 }catch{return fail('Estimate feedback is temporarily unavailable.',503);}
}

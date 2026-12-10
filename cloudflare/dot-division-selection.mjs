import {sessionAuthorized} from './opportunity.mjs';
import {recommendDotJobRoute} from './dot-operational-policy.mjs';
import {hasDotPrivateContact} from './dot-customer.mjs';

const ROOT='/api/dot/division-estimates';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const key=/^[a-f0-9]{64}$/;
const digest=async raw=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw))),byte=>byte.toString(16).padStart(2,'0')).join('');
const reply=(data,status=200)=>Response.json(data,{status,headers:{'cache-control':'private, no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
const fail=(error,status=409)=>reply({error},status);
const stmt=(db,sql,...vals)=>db.prepare(sql).bind(...vals);
const now=()=>new Date().toISOString();
const unavailable=()=>fail('This selection workflow is unavailable.',503);
const changed=q=>Number(q?.meta?.changes)===1;
const parameters = ['bidId','confirmContactRelease','approveFourth'];
const verified = `q.verified_at IS NOT NULL AND a.industry=j.industry AND a.status='active'
 AND a.payment_status='confirmed' AND a.tier IN ('professional','elite')
 AND EXISTS (SELECT 1 FROM spc2_billing_bindings l JOIN dot_member_subscriptions m ON m.id=l.membership_id
   WHERE l.application_id=a.id AND l.subject_role='professional' AND l.subject_id=a.id
   AND m.subject_role='professional' AND m.subject_id=a.id AND l.package_key=a.industry||'-'||a.tier
   AND m.package_key=l.package_key AND m.status IN ('active','canceled','past_due')
   AND m.paid_through_at>?`;
const paidFilter = verified + ')';
const complete = `d.job_id=j.id AND d.professional_id=q.professional_id AND d.industry=j.industry
 AND d.estimate_status IN ('verified','selected') AND typeof(d.amount_cents)='integer' AND d.amount_cents>0
 AND (r.division<>'site-a' OR d.amount_cents<=50000) AND length(trim(d.description)) BETWEEN 3 AND 3000`;
const lane = `NOT EXISTS (SELECT 1 FROM dot_contractor_board_jobs b WHERE b.job_id=j.id)
 AND ((r.division='site-a' AND j.industry='construction') OR (r.division='automotive' AND j.industry='automotive'))`;
const join = `FROM spc2_bids q JOIN spc2_jobs j ON j.id=q.job_id
 JOIN dot_division_selection_routes r ON r.job_id=j.id
 JOIN spc2_applications a ON a.id=q.professional_id
 JOIN spc2_estimate_records d ON d.id=q.id`;
const count = `(SELECT COUNT(*) FROM spc2_bids x WHERE x.job_id=j.id AND x.verified_at IS NOT NULL AND x.status IN ('verified','selected','declined'))`;
const cap = `(j.bid_limit+CASE WHEN j.bid_limit=3 AND EXISTS(SELECT 1 FROM dot_division_fourth_estimates f WHERE f.job_id=j.id) THEN 1 ELSE 0 END)`;
const safeScope=desc=>typeof desc==='string'&&desc.length>=3&&desc.length<=3000&&!hasDotPrivateContact({description:desc})
 &&!/(?:https?:|www\.|\p{Cf})/iu.test(desc);
async function jsonBody(request,url){
 if(request.headers.get('origin')!==url.origin||!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||''))
  return {response:fail('Make the request from the ProConnect workspace.',403)};
 const reader=request.body?.getReader();if(!reader)return {response:fail('Request body required.',400)};
 try{
  const decoder=new TextDecoder('utf-8',{fatal:true});let size=0,value='';
  for(;;){const {done,value:bytes}=await reader.read();if(done)break;
   size+=bytes.length;if(size>1200){await reader.cancel();throw new Error('Oversize');}value+=decoder.decode(bytes,{stream:true});
  }
  const data=JSON.parse(value+decoder.decode());
  if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).some(name=>!parameters.includes(name)))throw new Error('Invalid body');
  return {data};
 }catch{return {response:fail('Invalid request.',400)};}
}
async function owner(request,env,url,id){
 if(!await sessionAuthorized(request,env))return fail('Owner access required.',401);
 if(request.method!=='POST')return fail('Method not allowed.',405);
 const read=await jsonBody(request,url);if(read.response)return read.response;
 if(Object.keys(read.data).length)return fail('Routing uses the published screening decision only.',400);
 const current=await stmt(env.DB,`SELECT j.industry,s.assessment_json,s.version
 FROM spc2_jobs j JOIN dot_job_screening s ON s.job_id=j.id
 WHERE j.id=? AND s.state='published' AND j.status='open' AND NOT EXISTS(SELECT 1 FROM dot_contractor_board_jobs b WHERE b.job_id=j.id)`,id).first();
 if(!current)return fail('A published, unrouted Site A or Automotive screening record is required.');
 const destination=recommendDotJobRoute({industry:current.industry,assessment:JSON.parse(current.assessment_json)});
 if(!['site-a','automotive'].includes(destination.division))return fail('Use the proper division for this published job.');
 const q=await stmt(env.DB,`INSERT INTO dot_division_selection_routes(job_id,division,routed_at)
 SELECT j.id,?,? FROM spc2_jobs j JOIN dot_job_screening s ON s.job_id=j.id
 WHERE j.id=? AND s.state='published' AND j.status='open' AND s.version=?
 AND NOT EXISTS(SELECT 1 FROM dot_contractor_board_jobs b WHERE b.job_id=j.id) ON CONFLICT(job_id) DO NOTHING`,
 destination.division,now(),id,current.version).run();
 return changed(q)?reply({division:destination.division},201):fail('The job was already routed or is no longer eligible.');
}
async function customer(request,env,url,id,action){
 const db=env.DB,raw=request.headers.get('x-customer-key')||'';
 if(!key.test(raw))return fail('Private customer key required.',401);
 const ownership=await digest(raw);
 const job=await stmt(db,`SELECT j.id,j.status,j.bid_limit,r.division, ${count} AS received,${cap} AS cap,
  f.job_id IS NOT NULL AS fourth,s.bid_id AS selected
  FROM spc2_jobs j JOIN dot_division_selection_routes r ON r.job_id=j.id
  LEFT JOIN dot_division_fourth_estimates f ON f.job_id=j.id LEFT JOIN dot_division_selections s ON s.job_id=j.id
  WHERE j.id=? AND j.customer_key_hash=? AND ${lane}`,id,ownership).first();
 if(!job)return fail('Job not found or access denied.',404);
 if(!action&&request.method==='GET'){
   const records=await stmt(db,`SELECT q.id,q.status,d.description,d.amount_cents,a.business
     ${join} WHERE j.id=? AND ${lane} AND ${complete}
     AND ((q.id=? AND q.status='selected') OR (q.status='verified' AND ${paidFilter}))
     ORDER BY q.verified_at,q.id LIMIT 4`,id,job.selected||'',Math.floor(Date.now()/1000)).all();
   return reply({division:job.division,state:job.status,canAuthorizeFourth:job.status==='open'&&job.bid_limit===3&&job.received===3&&!job.fourth,
     selectedBidId:job.selected||null, estimates:(records.results||[]).filter(r=>safeScope(r.description)).map(r=>({
      id:r.id,scope:r.description,totalCents:r.amount_cents,status:r.status,professional:r.business
     }))});
 }
 if(!action||request.method!=='POST')return fail('Method not allowed.',405);
 const read=await jsonBody(request,url);if(read.response)return read.response;
 const data=read.data;
 if(action==='fourth'){
   if(data.approveFourth!==true||Object.keys(data).length!==1)return fail('Explicit fourth-estimate approval is required.',400);
   const q=await stmt(db,`INSERT INTO dot_division_fourth_estimates(job_id,approved_at)
     SELECT j.id,? FROM spc2_jobs j JOIN dot_division_selection_routes r ON r.job_id=j.id
     WHERE j.id=? AND j.customer_key_hash=? AND j.status='open' AND j.bid_limit=3 AND ${count}=3 AND ${lane}
       AND NOT EXISTS(SELECT 1 FROM dot_division_selections s WHERE s.job_id=j.id)
       AND NOT EXISTS(SELECT 1 FROM spc2_bids b WHERE b.job_id=j.id AND b.status='selected')
     ON CONFLICT(job_id) DO NOTHING`,now(),id,ownership).run();
   return changed(q)?reply({fourthApproved:true}):fail('A fourth estimate is not currently available.');
 }
 if(data.confirmContactRelease!==true||!uuid.test(data.bidId||'')||Object.keys(data).length!==2)
   return fail('Choose an estimate and explicitly authorize contact sharing.',400);
 if(job.selected)return job.selected===data.bidId&&job.status==='selected'?reply({selected:true}):fail('A different estimate has already been selected.');
 const check=await stmt(db,`SELECT d.description ${join} WHERE j.id=? AND q.id=? AND ${complete}`,id,data.bidId).first();
 if(!safeScope(check?.description))return fail('No complete estimate is available to select.');
 const q=await stmt(db,`INSERT INTO dot_division_selections(job_id,bid_id,selected_at)
  SELECT q.job_id,q.id,? ${join} WHERE j.id=? AND j.customer_key_hash=? AND q.id=? AND d.description=?
  AND q.status='verified' AND j.status='open' AND ${lane} AND ${complete} AND ${paidFilter}
  AND ${count}<=${cap}
  AND NOT EXISTS(SELECT 1 FROM dot_division_selections s WHERE s.job_id=j.id)
  AND NOT EXISTS(SELECT 1 FROM spc2_bids s WHERE s.job_id=j.id AND s.status='selected')
  ON CONFLICT(job_id) DO NOTHING`,now(),id,ownership,data.bidId,check.description,Math.floor(Date.now()/1000)).run();
 if(changed(q))return reply({selected:true});
 const winner=await stmt(db,'SELECT bid_id FROM dot_division_selections WHERE job_id=?',id).first();
 return winner?.bid_id===data.bidId?reply({selected:true}):fail('This estimate is not eligible or another estimate was selected.');
}
async function pro(request,env,id){
 if(request.method!=='GET')return fail('Method not allowed.',405);
 const raw=request.headers.get('x-pro-token')||'';
 if(!key.test(raw))return fail('Professional access key required.',401);
 const row=await stmt(env.DB,`SELECT j.customer_private ${join}
 JOIN dot_division_selections s ON s.job_id=j.id AND s.bid_id=q.id
 WHERE q.id=? AND a.access_hash=? AND a.industry=j.industry AND q.status='selected' AND j.status='selected' AND ${lane}`,id,await digest(raw)).first();
 if(!row)return fail('Selected estimate not found or access denied.',404);
 const fields=JSON.parse(row.customer_private);
 return reply({contact:Object.fromEntries(['name','email','phone','address'].filter(k=>typeof fields[k]==='string').map(k=>[k,fields[k]]))});
}
export async function dotDivisionSelectionApi(request,env,url=new URL(request.url)){
 if(url.pathname!==ROOT&&!url.pathname.startsWith(ROOT+'/'))return null;
 if(env.DOT_DIVISION_SELECTION!=='1'||env.DOT_JOB_SCREENING!=='1'||env.DOT_MANAGER_DUTIES!=='1'||env.SPC2_BILLING_LIFECYCLE!=='1')return unavailable();
 const [group,id,action,...extra]=url.pathname.slice(ROOT.length+1).split('/');
 if(extra.length||!uuid.test(id||''))return fail('Not found.',404);
 try{
  if(group==='owner'&&!action)return await owner(request,env,url,id);
  if(group==='jobs'&&(!action||['select','fourth'].includes(action)))return await customer(request,env,url,id,action);
  if(group==='professional'&&action==='contact')return await pro(request,env,id);
  return fail('Not found.',404);
 }catch{return unavailable();}
}

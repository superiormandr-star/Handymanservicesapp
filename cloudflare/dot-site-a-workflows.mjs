import {sessionAuthorized} from './opportunity.mjs';
import {hasDotPrivateContact} from './dot-customer.mjs';
import {SITE_A_TERMS,siteAPlanFor} from './dot-site-a-policy.mjs';
const API='/api/site-a', id=/^[a-f0-9-]{36}$/, key=/^[a-f0-9]{64}$/;
const json=(data,status=200)=>Response.json(data,{status,headers:{'cache-control':'private, no-store','x-content-type-options':'nosniff'}});
const fail=(error,status=400)=>json({error},status);
const str=(v,max)=>typeof v==='string'&&v.trim().length<=max?v.trim():'';
const paidCustomer="EXISTS(SELECT 1 FROM dot_customer_entitlements e WHERE e.customer_id=s.account_id AND e.status='active' AND e.period_start<=unixepoch() AND e.period_end>unixepoch())";
const livePaid="m.status IN ('active','canceled','past_due') AND m.paid_through_at>unixepoch()";
const qualified="a.industry='construction' AND b.subject_role='professional' AND m.subject_role='professional' AND b.subject_id=a.id AND m.subject_id=a.id AND m.package_key=b.package_key AND b.package_key='construction-'||a.tier AND m.package_key IN ('construction-professional','construction-elite')";
const join="spc2_applications a JOIN spc2_billing_bindings b ON b.application_id=a.id JOIN dot_member_subscriptions m ON m.id=b.membership_id";
const used="COALESCE((SELECT SUM(u.quantity) FROM dot_member_credit_usage u WHERE u.period_id=p.id AND u.source='included'),0)";
const picked="NOT EXISTS(SELECT 1 FROM dot_site_a_selections z WHERE z.job_id=x.job_id)";
const activePeriod="p.period_start<=unixepoch() AND p.period_end>unixepoch() AND p.period_end=m.paid_through_at AND p.included_units=7";
const trackQuery="SELECT s.*,j.customer_private,j.industry,j.status FROM dot_job_screening s JOIN spc2_jobs j ON j.id=s.job_id";
const lookup=(db,job)=>db.prepare(trackQuery+' WHERE s.job_id=?').bind(job).first();
async function hash(value){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
 return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
}
async function body(request){
 if(!request.headers.get('content-type')?.startsWith('application/json')||!request.body)return null;
 const reader=request.body.getReader(),decoder=new TextDecoder();let raw='',len=0;
 for(;;){const {value,done}=await reader.read();if(done)break;if((len+=value.byteLength)>6000){await reader.cancel();return null;}
  raw+=decoder.decode(value,{stream:true});}
 try{const out=JSON.parse(raw+decoder.decode());return out&&typeof out==='object'&&!Array.isArray(out)?out:null;}catch{return null;}
}
async function publishSiteA(db,r){
 const data=JSON.parse(r.assessment_json||'null')?.siteAHandoff;
 if(!data||!SITE_A_TERMS[data.tier]||r.status!=='pending_screening'||r.last_actor!=='owner'||
  !['site_a_reviewed','site_a_waiting'].includes(r.last_action))return null;
 const at=new Date().toISOString();
 const eligible=data.decision==='free'?'1=1':paidCustomer;
 const proof=await db.prepare('SELECT 1 AS ok FROM dot_job_screening s WHERE s.job_id=? AND '+eligible).bind(r.job_id).first();
 if(!proof){
  if(r.state==='membership_required')return r.state;
  const u=await db.prepare("UPDATE dot_job_screening SET state='membership_required',version=version+1,updated_at=?,last_actor='owner',last_action='site_a_waiting',last_note='Waiting for confirmed customer membership.' WHERE job_id=? AND version=? AND state='reviewed'").bind(at,r.job_id,r.version).run();
  return u.meta?.changes===1?'membership_required':null;
 }
 const create=db.prepare("INSERT INTO dot_site_a_board_jobs(job_id,tier,public_title,public_city,public_scope,value_cents,routed_at) "+
  "SELECT s.job_id,?,?,?,?,?,unixepoch() FROM dot_job_screening s JOIN spc2_jobs j ON j.id=s.job_id "+
  "WHERE s.job_id=? AND s.version=? AND s.state IN ('reviewed','membership_required') AND j.status='pending_screening' AND j.industry='construction' AND "+eligible)
  .bind(data.tier,data.title,data.city,data.scope,data.projectCents,r.job_id,r.version);
 const publish=db.prepare("UPDATE dot_job_screening SET state='published',version=version+1,updated_at=?,last_actor='owner',last_action='publish',last_note='Published to one matching Site A board.' "+
  "WHERE job_id=? AND version=? AND state IN ('reviewed','membership_required') AND EXISTS(SELECT 1 FROM dot_site_a_board_jobs WHERE job_id=? AND tier=?)")
  .bind(at,r.job_id,r.version,r.job_id,data.tier);
 const [,result]=await db.batch([create,publish]);
 return result.meta?.changes===1?'published':null;
}
export async function resumeSiteAJobs(env){
 if(env.DOT_SITE_A_BOARDS!=='1'||!env.DB)return;
 const todo=(await env.DB.prepare(trackQuery+" WHERE s.state='membership_required' AND s.last_actor='owner' AND s.last_action='site_a_waiting' AND "+paidCustomer+" ORDER BY s.updated_at LIMIT ?").bind(12).all()).results;
 for(const job of todo)try{await publishSiteA(env.DB,job);}catch{}
}

export async function dotSiteAApi(request,env,url){
 if(!url.pathname.startsWith(API+'/'))return null;
 if(env.DOT_SITE_A_BOARDS!=='1'||!env.DB)return fail('Site A boards are unavailable.',503);
 const db=env.DB, path=url.pathname.slice(API.length),post=request.method==='POST';
 if(!post&&request.method!=='GET')return fail('Method not allowed.',405);
 if(post&&request.headers.get('origin')!==url.origin)return fail('Use the same-site form.',403);
 try{
  if(path==='/owner/handoff'&&post){
   if(!await sessionAuthorized(request,env))return fail('Owner sign-in required.',401);
   const d=await body(request), tier=siteAPlanFor(d?.projectCents), title=str(d?.title,100),city=str(d?.city,80),scope=str(d?.scope,1200);
   if(!tier||!id.test(d?.jobId||'')||!Number.isSafeInteger(d?.version)||d?.handymanScope!==true||d?.privacyReviewed!==true||
     !Number.isSafeInteger(d.laborCents)||d.laborCents<=0||d.laborCents>d.projectCents||
     !['basic','complex'].includes(d.complexity)||!['professional','customer','none'].includes(d.materialsSource)||
     title.length<3||city.length<2||scope.length<15)return fail('Verify Site A scope, project value and anonymous summary.');
   const r=await lookup(db,d.jobId);
   if(!r||r.industry!=='construction'||r.status!=='pending_screening'||r.version!==d.version||['published','rejected'].includes(r.state))return fail('The job changed. Refresh the private queue.',409);
   if(hasDotPrivateContact({...JSON.parse(r.customer_private),title,city,description:scope}))
    return fail('Keep names, street addresses and contact details out of the board summary.');
   const decision=d.complexity==='basic'&&d.laborCents<=20000&&d.materialsSource!=='professional'?'free':'paid';
   const assessment={decision,projectCents:d.projectCents,laborCents:d.laborCents,complexity:d.complexity,materialsSource:d.materialsSource,
    routing:{division:'site-a',boardKey:tier},siteAHandoff:{tier,decision,title,city,scope,projectCents:d.projectCents}};
   const at=new Date().toISOString(), packed=JSON.stringify(assessment);
   const saved=await db.prepare("UPDATE dot_job_screening SET state='reviewed',version=version+1,updated_at=?,last_actor='owner',last_action='site_a_reviewed',last_note='Owner approved the Site A scope and value.',assessment_json=? WHERE job_id=? AND version=?").bind(at,packed,r.job_id,r.version).run();
   if(saved.meta?.changes!==1)return fail('This job changed. Refresh and check it again.',409);
   const state=await publishSiteA(db,{...r,state:'reviewed',last_actor:'owner',last_action:'site_a_reviewed',version:r.version+1,assessment_json:packed});
   return state?json({ok:true,boardKey:tier,job:{state}}):fail('Decision saved; refresh before retrying the handoff.',409);
  }

  const customer=path.match(/^\/customer\/([a-f0-9-]{36})(?:\/(select))?$/);
  if(customer){
   const raw=request.headers.get('x-customer-key')||'',job=customer[1];
   if(!key.test(raw))return fail('Private job key required.',401);
   const owned=await db.prepare("SELECT j.status FROM spc2_jobs j JOIN dot_site_a_board_jobs x ON x.job_id=j.id WHERE j.id=? AND j.customer_key_hash=?").bind(job,await hash(raw)).first();
   if(!owned)return fail('No matching Site A job.',404);
   if(!post&&!customer[2]){
    const list=await db.prepare("SELECT q.id,q.amount_cents AS amountCents,q.scope,q.materials,a.business AS businessName FROM dot_site_a_estimates q JOIN spc2_applications a ON a.id=q.professional_id WHERE q.job_id=? ORDER BY q.created_at,q.id").bind(job).all();
    const selected=await db.prepare('SELECT estimate_id FROM dot_site_a_selections WHERE job_id=?').bind(job).first();
    return json({estimates:list.results,selectedEstimateId:selected?.estimate_id??null,canSelect:owned.status==='open'&&!selected});
   }
   if(post&&customer[2]){
    const d=await body(request);if(!id.test(d?.estimateId||''))return fail('Choose an estimate for this job.');
    const row=await db.prepare("INSERT INTO dot_site_a_selections(job_id,estimate_id,selected_at) SELECT q.job_id,q.id,unixepoch() FROM dot_site_a_estimates q JOIN spc2_jobs j ON j.id=q.job_id WHERE q.id=? AND q.job_id=? AND j.status='open' ON CONFLICT(job_id) DO NOTHING").bind(d.estimateId,job).run();
    return row.meta?.changes===1?json({selected:true}):fail('This estimate cannot be selected.',409);
   }
   return fail('Method not allowed.',405);
  }
  const raw=request.headers.get('x-membership-key')||'';
  if(!key.test(raw))return fail('Sign in with a Site A professional membership key.',401);
  const digest=await hash(raw);
  const profile=await db.prepare("SELECT a.id,m.package_key,m.id AS membership FROM "+join+" WHERE a.access_hash=? AND "+qualified).bind(digest).first();
  if(!profile)return fail('A Site A Professional or Elite membership is required.',403);
  const contact=path.match(/^\/contact\/([a-f0-9-]{36})$/);
  if(contact&&!post){
   const row=await db.prepare("SELECT j.customer_private FROM dot_site_a_selections s JOIN dot_site_a_estimates q ON q.id=s.estimate_id AND q.job_id=s.job_id JOIN spc2_jobs j ON j.id=s.job_id WHERE s.job_id=? AND q.professional_id=?").bind(contact[1],profile.id).first();
   if(!row)return fail('This customer has not selected your estimate.',404);
   const {name,email,phone,address}=JSON.parse(row.customer_private);
   return json({contact:{name,email,phone,address}});
  }
  const estimates=path==='/my-estimates'&&!post;
  if(estimates){
   const out=await db.prepare("SELECT q.job_id AS jobId,x.public_title AS title,q.amount_cents AS amountCents,z.estimate_id=q.id AS selected FROM dot_site_a_estimates q JOIN dot_site_a_board_jobs x ON x.job_id=q.job_id LEFT JOIN dot_site_a_selections z ON z.job_id=q.job_id WHERE q.professional_id=? ORDER BY q.created_at DESC LIMIT 100").bind(profile.id).all();
   return json({estimates:out.results});
  }
  const grant=await db.prepare("SELECT p.id,p.period_end AS end,"+used+" AS used FROM "+join+
   " JOIN dot_member_credit_periods p ON p.membership_id=m.id WHERE a.id=? AND m.id=? AND "+qualified+" AND "+livePaid+" AND "+activePeriod+" LIMIT 2").bind(profile.id,profile.membership).all();
  if(grant.results?.length!==1)return fail('No verified paid Site A estimate cycle is available.',403);
  const period=grant.results[0],terms=SITE_A_TERMS[profile.package_key];
  if(path==='/board'&&!post){
   const jobs=await db.prepare("SELECT x.job_id AS id,x.public_title AS title,x.public_city AS city,x.public_scope AS scope,x.value_cents AS valueCents "+
    "FROM dot_site_a_board_jobs x JOIN spc2_jobs j ON j.id=x.job_id WHERE x.tier=? AND x.value_cents<=? AND j.status='open' AND "+picked+
    " AND (SELECT COUNT(*) FROM dot_site_a_estimates z WHERE z.job_id=x.job_id)<j.bid_limit ORDER BY x.routed_at DESC LIMIT 100").bind(profile.package_key,terms.maxCents).all();
   return json({plan:terms.label,remaining:Math.max(0,terms.included-period.used),endsAt:period.end,jobs:jobs.results});
  }
  const estimate=path.match(/^\/board\/([a-f0-9-]{36})\/estimate$/);
  if(!estimate||!post)return fail('Not found.',404);
  const data=await body(request),scope=str(data?.scope,1200),materials=str(data?.materials,800),signature=str(data?.signature,100);
  if(!Number.isSafeInteger(data?.amountCents)||data.amountCents<=0||data.amountCents>terms.maxCents||
    scope.length<15||materials.length<2||signature.length<2||data.lawfulWork!==true)
   return fail('Provide a signed non-itemized estimate within the plan ceiling and confirm that you can lawfully perform the work.');
  const estimateId=crypto.randomUUID();
  const out=await db.prepare("INSERT INTO dot_site_a_estimates(id,job_id,professional_id,period_id,amount_cents,scope,materials,signature,created_at) "+
   "SELECT ?,x.job_id,a.id,p.id,?,?,?,?,unixepoch() FROM "+join+" JOIN dot_member_credit_periods p ON p.membership_id=m.id "+
   "JOIN dot_site_a_board_jobs x ON x.tier=m.package_key JOIN spc2_jobs j ON j.id=x.job_id "+
   "WHERE a.id=? AND m.id=? AND p.id=? AND x.job_id=? AND x.value_cents<=? AND j.status='open' AND "+qualified+" AND "+livePaid+" AND "+activePeriod+
   " AND "+picked+" AND "+used+"<7 AND (SELECT COUNT(*) FROM dot_site_a_estimates z WHERE z.job_id=x.job_id)<j.bid_limit ON CONFLICT(job_id,professional_id) DO NOTHING")
   .bind(estimateId,data.amountCents,scope,materials,signature,profile.id,profile.membership,period.id,estimate[1],terms.maxCents).run();
  return out.meta?.changes===1?json({estimateId},201):fail('Job, verified membership, estimate allowance, or customer slots are no longer available.',409);
 }catch{return fail('Site A could not complete this step. No change was confirmed.',503);}
}

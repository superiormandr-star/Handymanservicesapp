import {allowedDotSiteBRouting,DOT_POLICY_VERSION,dotPolicyAcceptance} from './dot-operational-policy.mjs';
import { sessionAuthorized } from './opportunity.mjs';
import { hasDotPrivateContact } from './dot-customer.mjs';
import { calculateContractorWorksheet, CONTRACTOR_PACKAGES as DOT_CONTRACTOR_TERMS } from '../public/dot-contractor-estimate.mjs';
import { siteBStandaloneEstimate } from './dot-site-b-standalone-estimate.mjs';
export { DOT_CONTRACTOR_TERMS };
// Confirmed package terms. The feature flag still requires coordinated integration release.
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const keyformat = /^[a-f0-9]{64}$/;
const codeformat = /^(?:A|B2?|C[0-9]{1,2}[A-Z]?)$/;
const text = (v,min,max) => typeof v==='string' && v.trim().length>=min && v.trim().length<=max ? v.trim() : '';
const positive = (n,max) => Number.isSafeInteger(n) && n>0 && n<=max;
const json = (body,status=200)=>Response.json(body,{status,headers:{'cache-control':'private, no-store','x-content-type-options':'nosniff'}});
const fail = (error,status=400)=>json({error},status);
const changed = (r)=> Number(r?.meta?.changes)===1;
const hex = (bytes)=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
const hash = async (v)=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))));
const nowSeconds = ()=>Math.floor(Date.now()/1000);
const termsFor = (tier)=>Object.hasOwn(DOT_CONTRACTOR_TERMS,tier)?DOT_CONTRACTOR_TERMS[tier]:null;
const all = async(stmt)=>(await stmt.all()).results||[];
const rowToEstimate = r => ({id:r.id,business:r.business_name,totalCents:r.total_cents,
  scope:r.scope,materials:r.materials,signedBy:r.signed_by,lineItems:JSON.parse(r.line_items),schedule:r.schedule||null,estimateType:termsFor(r.tier)?.type,createdAt:r.created_at});
const boardProjection = r=>({id:r.job_id,title:r.public_title,city:r.public_city,scope:r.public_scope,
  trade:r.license_scope,projectValueCents:r.value_cents});
const noContactPattern = /(?:https?:\/\/|www\.|\b\S+@\S+\b|(?:\d[(). -]*){7,})/i;
const sameOrigin = (r,u)=>r.headers.get('origin')===u.origin && /^application\/json(?:;|$)/i.test(r.headers.get('content-type')||'');
async function payload(request){
  if(Number(request.headers.get('content-length')||0)>24576 || !request.body) throw Error('Invalid body');
  const rd=request.body.getReader(),decoder=new TextDecoder(); let body='',size=0;
  for(;;){const {done,value}=await rd.read();if(done)break;size+=value.byteLength;if(size>24576){await rd.cancel();throw Error('Invalid body');}body+=decoder.decode(value,{stream:true});}
  const d=JSON.parse(body+decoder.decode());
  if(!d||typeof d!=='object'||Array.isArray(d)) throw Error('Invalid body');
  return d;
}
const activeSql="e.status='active' AND e.period_start<=? AND e.period_end>?";
const active = async(db,contractor,tier,now)=>db.prepare(
  "SELECT e.id FROM dot_contractor_entitlements e WHERE e.contractor_id=? AND e.tier=? AND "+activeSql+" ORDER BY e.period_start DESC LIMIT 1"
).bind(contractor,tier,now,now).first();
const isLicensed = (p,now) => p.review_state==='approved' && p.license_until>now;
async function contractor(db,request){
  const key=request.headers.get('x-contractor-key')||'';
  if(!keyformat.test(key)) return null;
  return db.prepare('SELECT * FROM dot_contractor_profiles WHERE key_hash=?').bind(await hash(key)).first();
}
async function ownJob(db,request,id){
  const key=request.headers.get('x-customer-key')||'';
  if(!keyformat.test(key))return null;
  return db.prepare('SELECT id,status,customer_private FROM spc2_jobs WHERE id=? AND industry=? AND customer_key_hash=?')
    .bind(id,'construction',await hash(key)).first();
}
async function routeCore(request,env,url,suffix){
  const db=env.DB, method=request.method, now=nowSeconds();
  const open=env.DOT_SITE_B_OPEN_ENROLLMENT==='1';
  if(!db) return fail('Storage unavailable.',503);
  if(!['GET','POST'].includes(method)) return fail('Method not allowed.',405);
  if(method==='POST'&&!sameOrigin(request,url)) return fail('Use the same-site form.',403);
  if(suffix.startsWith('/owner/')){
    if(!await sessionAuthorized(request,env)) return fail('Owner sign-in required.',401);
    if(suffix==='/owner/applications' && method==='GET'){
      if(open)return json({applications:[]});
      return json({applications:await all(db.prepare('SELECT id,business,email,license_no,review_state,license_until,license_scopes,review_note,created_at FROM dot_contractor_profiles ORDER BY created_at DESC LIMIT 100'))});
    }
    if(suffix==='/owner/license' && method==='POST'){
      if(open)return fail('Site B does not review licenses.',404);
      const d=await payload(request), note=text(d.note,3,500);
      const approve=d.decision==='approve', reject=d.decision==='reject';
      const scopes=Array.isArray(d.scopes)?[...new Set(d.scopes)]:[];
      if(!uuid.test(d.contractorId||'') || (!approve&&!reject) || !note ||
          (approve && (!Number.isSafeInteger(d.validUntil)||d.validUntil<=now||!scopes.length||scopes.length>20||!scopes.every(c=>codeformat.test(c)))))
        return fail('Record a decision and valid license verification.');
      const r=await db.prepare('UPDATE dot_contractor_profiles SET review_state=?,license_until=?,license_scopes=?,review_note=?,reviewed_at=? WHERE id=?')
        .bind(approve?'approved':'rejected',approve?d.validUntil:null,approve?JSON.stringify(scopes):null,note,now,d.contractorId).run();
      return changed(r)?json({state:approve?'approved':'rejected'}):fail('Application not found.',404);
    }
    if(suffix==='/owner/route' && method==='POST'){
      const d=await payload(request), terms=termsFor(d.tier);
      const title=text(d.title,3,100), city=text(d.city,2,80), scope=text(d.scope,10,1800);
      if(!uuid.test(d.jobId||'')||!terms||!positive(d.projectValueCents,terms.cap)||!title||!city||!scope||
          (!open&&!codeformat.test(d.licenseScope||''))||d.privacyReviewed!==true||[title,city,scope].some(v=>noContactPattern.test(v)))
        return fail('Review scope, licensing, value, and contact privacy before routing.');
      if(env.DOT_JOB_SCREENING==='1'&&!(await db.prepare("SELECT 1 AS verified FROM dot_job_screening WHERE job_id=? AND state='published'").bind(d.jobId).first()))
        return fail('This job must pass ProConnect screening before board routing.',409);
      if(env.DOT_MANAGER_DUTIES==='1'){
        const assessed=await db.prepare("SELECT assessment_json FROM dot_job_screening WHERE job_id=? AND state='published'").bind(d.jobId).first();
        if(!assessed||!allowedDotSiteBRouting({assessment:JSON.parse(assessed.assessment_json),requestedTier:d.tier,boardValueCents:d.projectValueCents}))
          return fail('The requested board or value conflicts with the screened route. Review the classification first.',409);
      }
      const source=await db.prepare("SELECT customer_private FROM spc2_jobs WHERE id=? AND industry='construction' AND status='open'").bind(d.jobId).first();
      if(!source)return fail('No open Construction job eligible for new routing.',409);
      const privateFields=JSON.parse(source.customer_private);
      if(hasDotPrivateContact({...privateFields,title,city,description:scope}))return fail('Remove customer details from the board summary.');
      const r=await db.prepare(
        "INSERT INTO dot_contractor_board_jobs(job_id,tier,public_title,public_city,public_scope,license_scope,value_cents,routed_at) "+
        "SELECT id,?,?,?,?,?,?,? FROM spc2_jobs WHERE id=? AND industry='construction' AND status='open' "+
        "ON CONFLICT(job_id) DO NOTHING").bind(d.tier,title,city,scope,(open?'general':d.licenseScope),d.projectValueCents,now,d.jobId).run();
      return changed(r)?json({routed:true},201):fail('No open Construction job eligible for new routing.',409);
    }
    return fail('Not found.',404);
  }
  if(suffix==='/apply' && method==='POST'){
    const d=await payload(request);
    if(!open&&d.providerType==='handyman') return json({error:'Site B is for licensed contractors. Use the handyman track.',site:'/#construction'},422);
    const business=text(d.business,3,100), email=text(d.email,5,180).toLowerCase(), license=open?'':text(d.licenseNumber,3,12);
    if(!business||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||(!open&&(d.providerType!=='contractor'||!/^\d{3,12}$/.test(license))))
      return fail(open?'Enter a business name and email.':'Enter your business, email, and California contractor license number.');
    const id=crypto.randomUUID(), accessKey=hex(crypto.getRandomValues(new Uint8Array(32)));
    await db.prepare('INSERT INTO dot_contractor_profiles(id,key_hash,business,email,license_no,created_at) VALUES(?,?,?,?,?,?)')
      .bind(id,await hash(accessKey),business,email,license,now).run();
    return json({id,accessKey,state:open?'ready':'pending'},201);
  }
  const customerPath=suffix.match(/^\/customer\/([a-f0-9-]{36})(?:\/(select|rating))?$/);
  if(customerPath){
    const [,id,action]=customerPath;
    if(!uuid.test(id)||!await ownJob(db,request,id)) return fail('Job not found or access denied.',404);
    if(!action&&method==='GET'){
      const entries=await all(db.prepare('SELECT q.id,q.business_name,q.total_cents,q.scope,q.materials,q.signed_by,q.line_items,q.schedule,q.created_at,b.tier FROM dot_contractor_estimates q JOIN dot_contractor_board_jobs b ON b.job_id=q.job_id WHERE q.job_id=? ORDER BY q.created_at').bind(id));
      const selected=await db.prepare('SELECT estimate_id AS id FROM dot_contractor_selections WHERE job_id=?').bind(id).first();
      return json({estimates:entries.map(rowToEstimate),selectedEstimateId:selected?.id||null});
    }
    if(action==='select'&&method==='POST'){
      const {estimateId}=await payload(request);
      if(!uuid.test(estimateId||'')) return fail('Select an estimate for this job.');
      // A single SELECT/INSERT is the write lock. Board and estimates also check for selections.
      const r=await db.prepare(
        "INSERT INTO dot_contractor_selections(job_id,estimate_id,selected_at) "+
        "SELECT q.job_id,q.id,? FROM dot_contractor_estimates q JOIN spc2_jobs j ON j.id=q.job_id "+
        "WHERE q.id=? AND q.job_id=? AND j.status='open' ON CONFLICT(job_id) DO NOTHING"
      ).bind(now,estimateId,id).run();
      return changed(r)?json({selected:true}):fail('Estimate not available for selection.',409);
    }
    if(action==='rating' && method==='POST'){
      const {stars}=await payload(request);
      if(!positive(stars,5))return fail('Choose one to five stars.');
      const r=await db.prepare('INSERT INTO dot_contractor_ratings(job_id,stars,created_at) SELECT job_id,?,? FROM dot_contractor_selections WHERE job_id=? ON CONFLICT(job_id) DO NOTHING')
        .bind(stars,now,id).run();
      return changed(r)?json({recorded:true},201):fail('Select a professional first. A rating can be saved once.',409);
    }
    return fail('Method not allowed.',405);
  }
  const profile=await contractor(db,request);
  if(!profile) return fail('Contractor access key required.',401);
  if(suffix==='/account' && method==='GET'){
    const licenseCurrent=!open&&isLicensed(profile,now);
    const accountEligible=open?profile.review_state!=='rejected':licenseCurrent;
    const periods=accountEligible?await all(db.prepare(
      'SELECT e.tier,e.period_start,e.period_end,(SELECT COUNT(*) FROM dot_contractor_estimates q WHERE q.entitlement_id=e.id) AS used '+
      'FROM dot_contractor_entitlements e WHERE e.contractor_id=? AND '+activeSql+' ORDER BY e.tier').bind(profile.id,now,now)):[];
    const allowances=periods.map(r=>{
      const limit=termsFor(r.tier).limit;
      return {tier:r.tier,limit,used:r.used,remaining:Math.max(0,limit-r.used),
        periodStart:new Date(r.period_start*1000).toISOString(),periodEnd:new Date(r.period_end*1000).toISOString(),
        standaloneEstimate:siteBStandaloneEstimate({tier:r.tier,accountEligible,used:r.used,limit,
          activePeriods:periods.filter(p=>p.tier===r.tier).length})};
    });
    return json({business:profile.business,state:open?(accountEligible?'ready':'restricted'):profile.review_state,licenseCurrent,accountEligible,tiers:allowances.map(r=>r.tier),allowances,reviewNote:profile.review_note||null});
  }
  if(suffix==='/estimates' && method==='GET'){
    const rows=await all(db.prepare(
      'SELECT q.id,q.job_id,b.public_title,q.total_cents,s.estimate_id FROM dot_contractor_estimates q '+
      'JOIN dot_contractor_board_jobs b ON b.job_id=q.job_id LEFT JOIN dot_contractor_selections s ON s.job_id=q.job_id '+
      'WHERE q.contractor_id=? ORDER BY q.created_at DESC LIMIT 100').bind(profile.id));
    return json({estimates:rows.map(r=>({id:r.id,jobId:r.job_id,title:r.public_title,totalCents:r.total_cents,selected:r.estimate_id===r.id}))});
  }
  const estimateDetail=suffix.match(/^\/estimates\/([a-f0-9-]{36})$/);
  if(estimateDetail && method==='GET'){
    const row=await db.prepare(
      'SELECT q.*,b.tier,b.public_title FROM dot_contractor_estimates q JOIN dot_contractor_board_jobs b ON b.job_id=q.job_id WHERE q.id=? AND q.contractor_id=?'
    ).bind(estimateDetail[1],profile.id).first();
    if(!row)return fail('Estimate not found.',404);
    return json({estimate:{...rowToEstimate(row),title:row.public_title,worksheet:JSON.parse(row.worksheet_json)}});
  }
  if(suffix==='/reconsider' && method==='POST'){
    if(open)return fail('Contact ProConnect for help with a restricted account.',409);
    const d=await payload(request);
    const justification=text(d.justification,10,500);
    if(!justification) return fail('Explain what should be reviewed.');
    const r=await db.prepare("UPDATE dot_contractor_profiles SET review_state='pending',license_until=NULL,license_scopes=NULL,review_note=? WHERE id=? AND review_state='rejected'")
      .bind(justification,profile.id).run();
    return changed(r)?json({state:'pending'}):fail('Only rejected applications can request reconsideration.',409);
  }
  const contactPath=suffix.match(/^\/contact\/([a-f0-9-]{36})$/);
  if(contactPath && method==='GET'){
    const contact=await db.prepare(
      'SELECT j.customer_private FROM dot_contractor_selections s JOIN dot_contractor_estimates q ON q.id=s.estimate_id AND q.job_id=s.job_id JOIN spc2_jobs j ON j.id=s.job_id WHERE s.job_id=? AND q.contractor_id=?'
    ).bind(contactPath[1],profile.id).first();
    if(!contact)return fail('Job not found or access denied.',404);
    const {name,email,phone,address}=JSON.parse(contact.customer_private);
    return json({contact:{name,email,phone,address}});
  }
  const match=suffix.match(/^\/board\/(contractor-contractor[123])(?:\/([a-f0-9-]{36})\/estimates)?$/);
  if(!match)return fail('Not found.',404);
  if(open?profile.review_state==='rejected':!isLicensed(profile,now))return fail(open?'This account is restricted.':'Current owner-verified contractor license required.',403);
  const [,tier,id]=match, terms=termsFor(tier), ent=await active(db,profile.id,tier,now);
  if(!ent)return fail('This exact membership is required.',403);
  const common = "FROM dot_contractor_board_jobs b JOIN spc2_jobs j ON j.id=b.job_id WHERE b.tier=? AND j.status='open' "+
    "AND b.value_cents<=? "+(open?"":"AND b.license_scope IN (SELECT value FROM json_each(?)) ")+
    "AND NOT EXISTS(SELECT 1 FROM dot_contractor_selections s WHERE s.job_id=b.job_id) "+
    "AND (SELECT count(*) FROM dot_contractor_estimates q WHERE q.job_id=b.job_id)<j.bid_limit"+(env.DOT_MANAGER_DUTIES==='1'?" + EXISTS(SELECT 1 FROM dot_site_b_fourth_estimates f WHERE f.job_id=b.job_id) ":" ");
  const boardArgs=open?[tier,terms.cap]:[tier,terms.cap,profile.license_scopes];
  if(!id&&method==='GET'){
    const data=await all(db.prepare('SELECT b.job_id,b.public_title,b.public_city,b.public_scope,b.license_scope,b.value_cents '+common+'ORDER BY b.routed_at DESC LIMIT 100')
      .bind(...boardArgs));
    return json({tier,jobs:data.map(boardProjection)});
  }
  if(!id||method!=='POST'||!uuid.test(id))return fail('Method not allowed.',405);
  const d=await payload(request);
  if(env.DOT_MANAGER_DUTIES==='1'&&(d.rulesAccepted!==true||d.rulesVersion!==DOT_POLICY_VERSION))return fail('Accept the current Rules & Regulations before submitting an estimate.',422);
  const scope=text(d.scope,10,2000),materials=text(d.materials,2,1500),signedBy=text(d.signedBy,2,100),items=d.lineItems??[];
  if(!scope||!materials||!signedBy||d.signatureConsent!==true||!positive(d.totalCents,terms.cap)||!Array.isArray(items)||
     (!terms.itemized&&items.length!==0)||(terms.itemized&&(!items.length||items.length>25||
       !items.every(i=>i&&text(i.label,2,160)&&positive(i.cents,terms.cap))||items.reduce((n,i)=>n+i.cents,0)!==d.totalCents)))
    return fail('Provide a signed estimate with scope, materials, and the required estimate format.');
  let worksheet=[];
  const schedule=d.schedule===undefined||d.schedule===''?'':text(d.schedule,2,1200);
  if(d.schedule!==undefined&&d.schedule!==''&&(!terms.itemized||!schedule))return fail('Scheduling notes are only available for Contractor 3.');
  if(d.worksheet!==undefined){
    if(!Array.isArray(d.worksheet))return fail('Invalid cost worksheet.');
    if(d.worksheet.length){
      let calculated;
      try{calculated=calculateContractorWorksheet(tier,d.worksheet)}catch(e){return fail(e.message);}
      if(calculated.subtotalCents!==d.totalCents)return fail('Worksheet subtotal and estimate total must match.');
      worksheet=calculated.rows;
      if(terms.itemized&&(items.length!==worksheet.length||!items.every((i,n)=>i.cents===worksheet[n].amountCents&&i.label.trim()===worksheet[n].label)))
        return fail('Itemized estimate lines must match the worksheet.');
    }
  }
  const estimate=crypto.randomUUID();
  const statement=db.prepare(
    'INSERT INTO dot_contractor_estimates(id,job_id,contractor_id,entitlement_id,total_cents,scope,materials,signed_by,line_items,business_name,created_at,worksheet_json,schedule) '+
    'SELECT ?,b.job_id,?,?,?,?,?,?,?,?,?,?,? '+common+"AND b.job_id=? "+
    "AND EXISTS(SELECT 1 FROM dot_contractor_entitlements e JOIN dot_contractor_profiles p ON p.id=e.contractor_id WHERE e.id=? AND e.contractor_id=? AND e.tier=? AND "+activeSql+
    (open?" AND p.review_state<>'rejected') ":" AND p.review_state='approved' AND p.license_until>? AND b.license_scope IN (SELECT value FROM json_each(p.license_scopes))) ")+
    "AND (SELECT count(*) FROM dot_contractor_estimates q WHERE q.entitlement_id=?)<? "+
    "ON CONFLICT(job_id,contractor_id) DO NOTHING"
  ).bind(estimate,profile.id,ent.id,d.totalCents,scope,materials,signedBy,JSON.stringify(items.map(i=>({label:i.label.trim(),cents:i.cents}))),profile.business,now,JSON.stringify(worksheet),schedule,
    ...boardArgs,id,ent.id,profile.id,tier,now,now,...(open?[]:[now]),ent.id,terms.limit);
  const r=env.DOT_MANAGER_DUTIES==='1'?(await db.batch([statement,dotPolicyAcceptance(db,{kind:'estimate',id:estimate,at:new Date().toISOString()})]))[0]:await statement.run();
  return changed(r)?json({estimateId:estimate},201):fail('Job unavailable, response limit reached, or estimate allowance exhausted.',409);
}
export async function dotContractorApi(request,env,url=new URL(request.url)){
  const prefix='/api/dot/contractor';
  if(url.pathname!==prefix&&!url.pathname.startsWith(prefix+'/'))return null;
  if(env.DOT_CONTRACTOR_APPROVED_TERMS!=='1')return fail('Contractor workspaces are not enabled.',503);
  try{return await routeCore(request,env,url,url.pathname.slice(prefix.length))}
  catch(e){if(e instanceof SyntaxError||e.message==='Invalid body')return fail('Invalid or oversized request.');
    return fail('Contractor workspace temporarily unavailable.',503);}
}

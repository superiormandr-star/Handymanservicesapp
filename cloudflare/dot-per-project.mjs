import { perProjectFees } from '../public/dot-per-project-fees.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const identityPattern = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/;
const prefix = '/api/bids/per-project';
const ownerPrefix='/api/owner/bids/per-project';
const feeTable='spc2_dot_per_project_fees';
const activityTable='spc2_dot_per_project_activity';
const table = 'spc2_dot_per_project_requests';
const headers = {'cache-control':'private, no-store','x-content-type-options':'nosniff'};
const reply = (data,status=200,extra={}) => Response.json(data,{status,headers:{...headers,...extra}});
const error = (message,status=400) => reply({error:message},status);

const selected = 'id,title,location,scope,bid_due_date,project_value_cents,upfront_cents,contingent_fee_estimate_cents,awarded_value_cents,status,created_at,updated_at';
function expose(row) {
  return {id:row.id,title:row.title,location:row.location,scope:row.scope,bidDueDate:row.bid_due_date,
    status:row.status,awardedValueCents:row.awarded_value_cents,createdAt:row.created_at,updatedAt:row.updated_at,fees:{
      currency:'USD',projectValueCents:row.project_value_cents,upfrontCents:row.upfront_cents,
      contingentFeeEstimateCents:row.contingent_fee_estimate_cents
    }};
}
function limitedText(value,min,max) {
  if (typeof value!=='string') return null;
  const text=value.trim();
  return text.length>=min && text.length<=max && !text.includes('\u0000') ? text : null;
}
function optionalDay(value) {
  if (value == null || value==='') return null;
  if (typeof value!=='string' || !/^[2][0-9]{3}-[0-9]{2}-[0-9]{2}$/.test(value)) return false;
  const date=new Date(value+'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10)===value ? value : false;
}
class BodyError extends Error {}
async function input(request) {
  const limit=8192;
  if (Number(request.headers.get('content-length'))>limit) throw new BodyError('Request is too large.',{cause:413});
  const reader=request.body?.getReader();
  if (!reader) throw new BodyError('Request body is required.',{cause:400});
  const decode=new TextDecoder('utf-8',{fatal:true}); let bytes=0, str='';
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if(done) break;
      bytes+=value.byteLength;
      if(bytes>limit) {
        await reader.cancel().catch(()=>{});
        throw new BodyError('Request is too large.',{cause:413});
      }
      str+=decode.decode(value,{stream:true});
    }
    return JSON.parse(str+decode.decode());
  } catch(e) {
    if (e instanceof BodyError) throw e;
    throw new BodyError('Invalid JSON.',{cause:400});
  } finally {reader.releaseLock();}
}
const keys = new Set(['submissionId','title','location','scope','bidDueDate','projectValueCents']);
function validate(data) {
  if (!data || typeof data!=='object' || Array.isArray(data) || Object.keys(data).some(k=>!keys.has(k))) return null;
  if (typeof data.submissionId!=='string' || !UUID.test(data.submissionId)) return null;
  const title=limitedText(data.title,5,120),location=limitedText(data.location,2,140),scope=limitedText(data.scope,20,1800);
  const day=optionalDay(data.bidDueDate);
  if (!title || !location || !scope || day===false) return null;
  try { return {submissionId:data.submissionId.toLowerCase(),title,location,scope,day,fees:perProjectFees(data.projectValueCents)}; }
  catch {return null;}
}

const selectedFees='kind,amount_cents,state,updated_at';
async function withFeeRecords(db,row) {
  const {results}=await db.prepare('SELECT '+selectedFees+' FROM '+feeTable+' WHERE request_id=? ORDER BY kind DESC').bind(row.id).all();
  if(results.length!==2) throw new Error('Fee records unavailable');
  return {...expose(row),feeRecords:results.map(fee=>({kind:fee.kind,amountCents:fee.amount_cents,state:fee.state,updatedAt:fee.updated_at}))};
}
const transitions={'in-progress':'requested','awarded':'in-progress','not-awarded':'in-progress'};
const selectedOwner = selected+',verification_reference';
async function ownerRequest(request,env,url,ownerAuthorized) {
  const parts=url.pathname===ownerPrefix?[]:url.pathname.slice(ownerPrefix.length+1).split('/');
  if(parts.length && (parts.length!==1 || !UUID.test(parts[0]))) return error('Not found.',404);
  const allowed=parts.length?['GET','POST']:['GET'];
  if(!allowed.includes(request.method))return reply({error:'Method not allowed.'},405,{allow:allowed.join(', ')});
  if(request.method==='POST' && request.headers.get('origin')!==url.origin)return error('Submit from Superior ProConnect.',403);
  if(typeof ownerAuthorized!=='function' || !env?.DB)return error('Owner project review is temporarily unavailable.',503);
  try {
    if(!await ownerAuthorized(request,env)) return error('Owner sign-in required.',401);
    const db=env.DB;
    if(!parts.length) {
      const {results}=await db.prepare('SELECT '+selected+' FROM '+table+
        " ORDER BY CASE status WHEN 'requested' THEN 0 WHEN 'in-progress' THEN 1 ELSE 2 END,updated_at DESC LIMIT 100").all();
      return reply({projects:(results||[]).map(expose)});
    }
    const id=parts[0].toLowerCase();
    let row=await db.prepare('SELECT '+selectedOwner+' FROM '+table+' WHERE id=?').bind(id).first();
    if(!row)return error('Project not found.',404);
    if(request.method==='POST') {
      if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||''))return error('JSON required.',415);
      const data=await input(request), permitted=['status','verified','verificationReference','awardedValueCents'];
      if(!data || typeof data!=='object' || Array.isArray(data) || Object.keys(data).some(k=>!permitted.includes(k)) ||
        typeof data.status!=='string' || !Object.hasOwn(transitions,data.status) || data.verified!==true)
        return error('Select a status and confirm that you reviewed the decision.');
      const reference=limitedText(data.verificationReference,5,500);
      if(!reference)return error('Enter the decision or verification source.');
      let awardedValue=null;
      if(data.status==='awarded') {
        try {awardedValue=perProjectFees(data.awardedValueCents).projectValueCents;}
        catch{return error('Enter the verified awarded contract value.');}
      } else if(data.awardedValueCents!=null)return error('Only an award can have an awarded contract value.');
      if(row.status!==data.status) {
        if(row.status!==transitions[data.status])return error('Project is not in the required current status.',409);
        const result=await db.prepare('UPDATE '+table+' SET status=?,verification_reference=?,awarded_value_cents=?,updated_at=? WHERE id=? AND status=?')
          .bind(data.status,reference,awardedValue,new Date().toISOString(),id,row.status).run();
        if(result.meta?.changes!==1)return error('Project was updated elsewhere. Reload before retrying.',409);
        row=await db.prepare('SELECT '+selectedOwner+' FROM '+table+' WHERE id=?').bind(id).first();
      } else if (row.verification_reference!==reference || row.awarded_value_cents!==awardedValue) {
        return error('This decision is already recorded. The saved verification was not changed.',409);
      }
    }
    const activity=await db.prepare('SELECT status,verification_reference,occurred_at FROM '+activityTable+
      ' WHERE request_id=? ORDER BY occurred_at,rowid').bind(id).all();
    const project={...await withFeeRecords(db,row),awardedValueCents:row.awarded_value_cents,
      verificationReference:row.verification_reference,activity:(activity.results||[]).map(event=>({
        status:event.status,verificationReference:event.verification_reference,occurredAt:event.occurred_at
      }))};
    return reply({project});
  } catch(e) {
    if(e instanceof BodyError)return error(e.message,e.cause);
    return error('Owner project review is temporarily unavailable.',503);
  }
}

/** Existing customerIdentity(request, env) must return a verified customer {id} or null, never caller-supplied identity. */
export async function dotPerProjectApi(request, env, {customerIdentity,ownerAuthorized}={}) {
  const url=new URL(request.url); const path=url.pathname;
  if(path===ownerPrefix || path.startsWith(ownerPrefix+'/'))return ownerRequest(request,env,url,ownerAuthorized);
  if (path!==prefix && !path.startsWith(prefix+'/')) return null;
  const parts=path===prefix?[]:path.slice(prefix.length+1).split('/');
  if (parts.length && (!UUID.test(parts[0]) || parts.length>2 || (parts.length===2 && parts[1]!=='withdraw'))) return error('Not found.',404);
  const method=parts.length===2?'POST':parts.length===1?'GET':'GET, POST';
  if (!method.split(', ').includes(request.method)) return reply({error:'Method not allowed.'},405,{allow:method});
  if (request.method==='POST' && request.headers.get('origin')!==url.origin) return error('Submit from Superior ProConnect.',403);
  if (typeof customerIdentity!=='function' || !env?.DB) return error('Project records are temporarily unavailable.',503);
  try {
    const customer=await customerIdentity(request,env);
    if (!customer || typeof customer.id!=='string' || !identityPattern.test(customer.id)) return error('Customer sign-in required.',401);
    const db=env.DB, customerId=customer.id;
    if (request.method==='GET') {
      if (!parts.length) {
        const {results}=await db.prepare('SELECT '+selected+' FROM '+table+' WHERE customer_id=? ORDER BY created_at DESC,id DESC LIMIT 100').bind(customerId).all();
        return reply({projects:(results||[]).map(expose)});
      }
      const row=await db.prepare('SELECT '+selected+' FROM '+table+' WHERE id=? AND customer_id=?').bind(parts[0].toLowerCase(),customerId).first();
      return row?reply({project:await withFeeRecords(db,row)}):error('Project not found.',404);
    }
    const now=new Date().toISOString();
    if (parts.length===2) {
      const id=parts[0].toLowerCase();
      await db.prepare('UPDATE '+table+" SET status='withdrawn',updated_at=? WHERE id=? AND customer_id=? AND status='requested'")
        .bind(now,id,customerId).run();
      const row=await db.prepare('SELECT '+selected+' FROM '+table+' WHERE id=? AND customer_id=?').bind(id,customerId).first();
      if(!row)return error('Project not found.',404);
      if(row.status!=='withdrawn')return error('This request is already being handled and cannot be withdrawn here.',409);
      return reply({project:await withFeeRecords(db,row)});
    }
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||'')) return error('JSON required.',415);
    const data=validate(await input(request));
    if (!data) return error('Enter a project name, location, scope, and valid project value.');
    const {fees}=data, id=crypto.randomUUID();
    const result=await db.prepare('INSERT INTO '+table+
      ' (id,customer_id,submission_id,title,location,scope,bid_due_date,project_value_cents,upfront_cents,contingent_fee_estimate_cents,created_at,updated_at)'+
      ' VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(customer_id,submission_id) DO NOTHING')
      .bind(id,customerId,data.submissionId,data.title,data.location,data.scope,data.day,fees.projectValueCents,
        fees.upfrontCents,fees.contingentFeeEstimateCents,now,now).run();
    const row=await db.prepare('SELECT '+selected+' FROM '+table+' WHERE customer_id=? AND submission_id=?').bind(customerId,data.submissionId).first();
    if (!row) return error('Project request could not be verified. Retry the same request.',503);
    if (row.title!==data.title || row.location!==data.location || row.scope!==data.scope ||
        row.bid_due_date!==data.day || row.project_value_cents!==fees.projectValueCents) return error('This request reference has already been used.',409);
    return reply({project:await withFeeRecords(db,row)},result.meta?.changes===1?201:200);
  } catch(e) {
    if (e instanceof BodyError) return error(e.message,e.cause);
    return error('Project records are temporarily unavailable.',503);
  }
}

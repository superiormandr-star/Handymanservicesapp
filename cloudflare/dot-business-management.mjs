// Separate, owner-only onboarding notes. No membership, billing, messaging, calendar, or bid side effects.
import { sessionAuthorized } from './opportunity.mjs';

const end = '/api/dot-business-management/intake';
const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const headers = {'cache-control':'private, no-store','x-content-type-options':'nosniff'};
const json = (x,status=200)=>Response.json(x,{status,headers});
const fail = (error,status=400)=>json({error},status);
const fields = 'id,business,requested_scope,status,created_at,updated_at';

async function getBody(request, limit=4096) {
  const reader = request.body?.getReader();
  if (!reader) return {error:'Request body required.'};
  const decoder = new TextDecoder('utf-8',{fatal:true});
  let size=0, raw='';
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if (done) break;
      size+=value.byteLength;
      if (size>limit) { await reader.cancel(); return {error:'Request is too large.',status:413}; }
      raw+=decoder.decode(value,{stream:true});
    }
    const data=JSON.parse(raw+decoder.decode());
    if (!data || Array.isArray(data) || typeof data!=='object') return {error:'Object required.'};
    return {data};
  } catch { return {error:'Invalid request body.'}; }
}
const clean = (value,min,max)=>typeof value==='string' && value.trim().length>=min &&
  value.trim().length<=max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value) ? value.trim() : null;

export async function dotBusinessManagementApi(request,env) {
  const url = new URL(request.url);
  const itemId = url.pathname.startsWith(end+'/') ? url.pathname.slice(end.length+1) : '';
  if (url.pathname!==end && !itemId) return null;
  if (!['GET','POST','PATCH'].includes(request.method) ||
      (request.method==='PATCH' ? !uuid.test(itemId) : url.pathname!==end))
    return fail('Method or route not allowed.',405);

  if (request.method!=='GET' && (request.headers.get('origin')!==url.origin ||
      request.headers.get('x-spc2-session')!=='1' ||
      request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json'))
    return fail('Use the signed-in owner workspace.',403);

  try {
    if (!await sessionAuthorized(request,env)) return fail('Owner access required.',401);
    if (request.method==='GET') {
      const {results} = await env.DB.prepare('SELECT '+fields+' FROM spc2_business_management_intake ORDER BY updated_at DESC,id DESC LIMIT 100').all();
      return json({items:results??[]});
    }
    const {data,error,status}=await getBody(request);
    if (error) return fail(error,status);
    const now=new Date().toISOString();
    if (request.method==='POST') {
      const id=typeof data.requestId==='string' ? data.requestId : '';
      const business=clean(data.business,2,120);
      const scope=clean(data.scope,5,1000);
      if (!uuid.test(id) || !business || !scope || Object.keys(data).some(k=>!['requestId','business','scope'].includes(k)))
        return fail('Enter a business name and a short scope note.');
      await env.DB.prepare("INSERT INTO spc2_business_management_intake (id,business,requested_scope,status,created_at,updated_at) VALUES (?,?,?,'requested',?,?) ON CONFLICT(id) DO NOTHING").bind(id,business,scope,now,now).run();
      const item=await env.DB.prepare('SELECT '+fields+' FROM spc2_business_management_intake WHERE id=?').bind(id).first();
      if (!item || item.business!==business || item.requested_scope!==scope) return fail('This draft has already been saved with different details.',409);
      return json({item},201);
    }
    if (Object.keys(data).length!==1 || !['reviewed','closed'].includes(data.status)) return fail('Use Reviewed or Closed only.');
    const item=await env.DB.prepare('SELECT '+fields+' FROM spc2_business_management_intake WHERE id=?').bind(itemId).first();
    if (!item) return fail('Intake not found.',404);
    if (item.status===data.status) return json({item});
    if (item.status==='closed') return fail('Closed intake cannot be reopened here.',409);
    const updated=await env.DB.prepare('UPDATE spc2_business_management_intake SET status=?,updated_at=? WHERE id=? AND status=? RETURNING '+fields).bind(data.status,now,itemId,item.status).first();
    if (!updated) return fail('Intake changed. Refresh and try again.',409);
    return json({item:updated});
  } catch {
    return fail('The intake workspace is unavailable. No service was activated.',503);
  }
}

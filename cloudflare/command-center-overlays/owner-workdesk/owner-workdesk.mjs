import { workdeskScript } from './owner-workdesk-ui.mjs';
const route = '/api/owner/manager/workdesk';
const script = '/owner-manager-workdesk.js';
const mailboxList = new Set(['gmail','outlook']);
const dbLimit = 25;
const clean = (s,n) => typeof s==='string' ? s.trim().slice(0,n) : '';
const goodId = s => typeof s==='string' && /^[a-zA-Z0-9_+=-]{1,512}$/.test(s);
const addr = s => /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(s) && s.length <= 254;
const email = value => {
  const s=clean(value,320);
  const a=(s.match(/<([^<>]+)>$/)?.[1] ?? s).trim();
  return addr(a) ? a : '';
};
const headers = {'cache-control':'private, no-store','x-content-type-options':'nosniff','x-robots-tag':'noindex, nofollow'};
const json = (data,status=200) => Response.json(data,{status,headers});
const header = (m,k) => m?.headers?.find?.(h=>h?.name?.toLowerCase()===k)?.value;
const toDate = d => clean(d,50);
const redactDraft = row => row && ({id:row.id, recipient:row.recipient, subject:row.subject,
  body:row.body,context:row.context,status:row.status,revision:row.revision,updatedAt:row.updated_at,decidedAt:row.decided_at});
const select = 'SELECT id,recipient,subject,body,context,status,revision,updated_at,decided_at FROM owner_workdesk_drafts';
const digest = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),b=>b.toString(16).padStart(2,'0')).join('');
async function serialBody(request) {
  if(Number(request.headers.get('content-length'))>24000 || !request.body) return null;
  const reader=request.body.getReader(); const decoder=new TextDecoder(); let text='', size=0;
  for(;;){const {done,value}=await reader.read(); if(done)break;
    size+=value.length;if(size>24000){await reader.cancel();return null;}
    text+=decoder.decode(value,{stream:true});}
  try{const v=JSON.parse(text+decoder.decode()); return v && typeof v==='object' && !Array.isArray(v) ? v : null;}catch{return null;}
}
async function section(db, sql, bind=[]) {
  try {const r=await db.prepare(sql).bind(...bind).all(); return {available:true,items:r.results??[]};}
  catch {return {available:false,items:[]};}
}
function inboxItem(m,mailbox) {
  return {id:goodId(m?.id)?m.id:null,subject:clean(m?.subject??header(m,'subject'),220)||'No subject',
    from:email(m?.from?.emailAddress?.address??header(m,'from')),
    preview:clean(m?.bodyPreview??m?.snippet??m?.text??(m?.body?.contentType?.toLowerCase()==='text'?m.body.content:''),850),
    receivedAt:toDate(m?.receivedDateTime??header(m,'date')),mailbox};
}
export async function workdesk(request,env,session,manager,now=()=>new Date().toISOString()) {
  const {pathname,origin}=new URL(request.url);
  if(pathname!==route && pathname!==script) return null;
  if(!['GET','HEAD','POST'].includes(request.method) || (pathname===script&&request.method==='POST'))
    return new Response(null,{status:405,headers:{...headers,allow:pathname===script?'GET, HEAD':'GET, HEAD, POST'}});
  if(request.method==='POST' && (request.headers.get('origin')!==origin ||
    !/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')??''))) return json({error:'Open the Work Desk from your Manager.'},403);
  if(!await session())return json({error:'Owner sign-in required.'},401);
  if(pathname===script)return new Response(request.method==='HEAD'?null:workdeskScript,{headers:{...headers,'content-type':'text/javascript; charset=utf-8'}});
  if(request.method==='HEAD')return new Response(null,{status:204,headers});
  const db=env.DB;
  if(!db)return json({error:'The private Work Desk database is unavailable.'},503);
  if(request.method==='GET') {
    const [drafts,estimates,followups]=await Promise.all([
      section(db,`${select} ORDER BY (status='pending') DESC,updated_at DESC LIMIT ?`,[dbLimit]),
      section(db,"SELECT id,status,created_at AS createdAt,CASE WHEN json_valid(data) THEN substr(json_extract(data,'$.customer'),1,120) ELSE NULL END AS customer FROM records WHERE kind='estimate' AND status IN ('draft','sent') ORDER BY created_at DESC LIMIT 12"),
      section(db,"SELECT id,note,due_at AS dueAt FROM business_manager_reminders WHERE completed_at IS NULL ORDER BY due_at LIMIT 12")
    ]);
    return json({drafts:{...drafts,items:drafts.items.map(redactDraft)},estimates,followups,sendEnabled:false});
  }
  const data=await serialBody(request);
  if(!data)return json({error:'Invalid or oversized request.'},400);
  try {
    if(data.action==='appointments') {
      const result=await manager({action:'calendar'});
      if(!result.ok) return json({error:'The Manager calendar is not available. No appointments were assumed.'},503);
      const info=await result.json();
      const items=(Array.isArray(info.calendar)?info.calendar:[]).filter(x=>x?.status!=='cancelled').slice(0,20)
        .map(x=>({title:clean(x.summary,180)||'Calendar event',start:toDate(x.start?.dateTime??x.start?.date),end:toDate(x.end?.dateTime??x.end?.date)}));
      return json({items});
    }
    if(data.action==='inbox') {
      if(!mailboxList.has(data.mailbox))return json({error:'Choose Gmail or Outlook.'},400);
      const result=await manager({action:'email-list',mailbox:data.mailbox,prompt:data.mailbox==='gmail'?'in:inbox newer_than:14d':''});
      if(!result.ok)return json({error:'That mailbox is not connected or could not be read from the Manager.'},503);
      const info=await result.json();
      const list=Array.isArray(info.email)?info.email:Array.isArray(info.email?.value)?info.email.value:[];
      return json({items:list.slice(0,8).map(x=>inboxItem(x,data.mailbox)).filter(x=>x.id&&x.from)});
    }
    if(data.action==='create'){
      let recipient,subject,context,source,keyData;
      if(data.mailbox!==undefined || data.messageId!==undefined){
        if(!mailboxList.has(data.mailbox)||!goodId(data.messageId))return json({error:'Choose a valid inbox message.'},400);
        const result=await manager({action:'email-read',mailbox:data.mailbox,id:data.messageId});
        if(!result.ok)return json({error:'Could not verify the original message.'},503);
        const m=(await result.json()).email;
        const verified=inboxItem(m,data.mailbox);
        if(verified.id!==data.messageId||!verified.from)return json({error:'Could not verify the sender.'},422);
        recipient=verified.from; subject='Re: '+verified.subject.replace(/^(Re:\s*)+/i,'');
        context=verified.preview;source=data.mailbox;keyData=data.messageId;
      }else{
        recipient=email(data.recipient);context=clean(data.context,850);subject=clean(data.subject,220)||'Your project';
        if(!recipient||!context)return json({error:'Enter the contact’s email and what they asked for.'},400);
        source='manual';keyData=[recipient.toLowerCase(),context.toLowerCase().replace(/\s+/g,' ')].join('\n');
      }
      if(/[\r\n]/.test(subject))return json({error:'Enter a one-line subject.'},400);
      const id=crypto.randomUUID();const key=source+':'+await digest(keyData);
      const body="Hi,\n\nThanks for reaching out. Could you send me the project city, what needs to be done, and a couple of photos if you have them? I'll review the scope and let you know what I can quote at a fixed price.\n\nThanks,\nOscar Ayala\nSuperior M and R\n909-352-3627";
      const at=now();
      const added=await db.prepare("INSERT INTO owner_workdesk_drafts(id,source_key,recipient,subject,body,context,status,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,'pending',1,?,?) ON CONFLICT(source_key) DO NOTHING").bind(id,key,recipient,subject,body,context,at,at).run();
      const row=await db.prepare(select+' WHERE source_key=?').bind(key).first();
      if(!row)return json({error:'The draft could not be saved.'},503);
      return json({draft:redactDraft(row),duplicate:added.meta?.changes===0},added.meta?.changes===0?200:201);
    }
    if(!['edit','approve','reject'].includes(data.action))return json({error:'The Work Desk does not send external mail.'},400);
    if(!/^[0-9a-f-]{36}$/.test(data.id??'')||!Number.isSafeInteger(data.revision)||data.revision<1)return json({error:'Open the latest draft and try again.'},400);
    const at=now();let op;
    if(data.action==='edit'){
      const recipient=clean(data.recipient,254),subject=clean(data.subject,220),body=clean(data.body,6500);
      if(!addr(recipient)||!subject||/[\r\n]/.test(subject)||!body)return json({error:'A valid recipient, one-line subject, and message are required.'},400);
      op=db.prepare("UPDATE owner_workdesk_drafts SET recipient=?,subject=?,body=?,revision=revision+1,updated_at=? WHERE id=? AND revision=? AND status='pending'").bind(recipient,subject,body,at,data.id,data.revision);
    }else{
      op=db.prepare("UPDATE owner_workdesk_drafts SET status=?,revision=revision+1,updated_at=?,decided_at=? WHERE id=? AND revision=? AND status='pending'").bind(data.action==='approve'?'approved':'rejected',at,at,data.id,data.revision);
    }
    const result=await op.run();
    if(result.meta?.changes!==1)return json({error:'That draft changed or was already reviewed. Refresh to see the latest version.'},409);
    const row=await db.prepare(select+' WHERE id=?').bind(data.id).first();
    return json({draft:redactDraft(row),sent:false});
  }catch{return json({error:'The Work Desk could not complete this request. No email was sent.'},503);}
}

'use strict';
(() => {
 const workspace=document.querySelector('#workspace');
 if(!workspace)return;
 const make=(t,text,parent)=>{const n=document.createElement(t);if(text!==undefined)n.textContent=text;if(parent)parent.append(n);return n;};
 const button=(text,parent,fn)=>{const b=make('button',text,parent);b.type='button';b.className='button secondary';b.onclick=fn;return b;};
 const isOpen=()=>!workspace.hidden;
 async function api(path,data){
  const r=await fetch(path,{method:data?'POST':'GET',redirect:'error',cache:'no-store',headers:{'x-spc2-session':'1',...(data?{'content-type':'application/json'}:{})},body:data?JSON.stringify(data):undefined});
  const out=await r.json();
  if(!r.ok)throw Error(out.error||out.outcome?.replaceAll('_',' ')||'This integration is not available.');
  return out;
 }
 const scope='/api/proconnect-admin';
 const top=make('section');top.className='card';workspace.append(top);
 function create(title,desc){
  const details=make('details',undefined,top);
  make('summary',title,details);
  make('p',desc,details);
  return details;
 }
 const day=create('Daily operations reports','Private dated alerts. An unavailable source is not a zero count.');
 const d=make('div',undefined,day);
 async function reports(){
  d.replaceChildren();if(!isOpen())return;
  try{
   const data=await api(scope+'/daily');
   if(!isOpen()||!day.open)return;
   if(!data.reports.length)make('p','No daily snapshot yet.',d);
   for(const r of data.reports){
    const article=make('article',undefined,d);
    make('h3',r.date+' (Pacific)',article);
    const ul=make('ul',undefined,article);
    for(const a of r.alerts)make('li',a.code.replaceAll('-',' ')+(a.count===null?'':' · '+a.count),ul);
    if(!r.alerts.length)make('li','No alerts in the available sources.',ul);
    if(r.unavailableSources.length)make('p','Sources unavailable: '+r.unavailableSources.join(', '),article);
   }
  }catch(e){if(isOpen()&&day.open)make('p',e.message,d);}
 }
 day.addEventListener('toggle',()=>{if(day.open)reports();else d.replaceChildren();});
 button('Capture today’s report',day,async()=>{try{await api(scope+'/daily',{});await reports();}catch(e){d.replaceChildren();make('p',e.message,d);}});
 const complaints=create('Private estimate complaints','Only the owner can review or resolve complaints. No message is sent.');
 const c=make('div',undefined,complaints);
 const feedback='/api/dot/estimate-feedback/owner';
 async function loadComplaints(){
  c.replaceChildren();if(!isOpen())return;
  try{
   const {complaints:rows}=await api(feedback);
   if(!isOpen()||!complaints.open)return;
   if(!rows.length)make('p','No complaints reported.',c);
   for(const r of rows){
    const row=make('article',undefined,c);make('h3','Complaint · '+({automotive:'Automotive','site-a':'Site A','site-b':'Site B'}[r.division]||'Estimate')+' · '+r.role,row);
    make('p',r.body,row);make('small',r.reviewState+' · '+r.createdAt,row);
    const state=r.reviewState==='open'?'reviewed':r.reviewState==='reviewed'?'resolved':null;
    if(state)button(state==='reviewed'?'Mark reviewed':'Mark resolved',row,async()=>{
     try{await api(feedback+'/'+encodeURIComponent(r.id),{state});await loadComplaints();}catch(e){make('p',e.message,row);}
    });
   }
  }catch(e){if(isOpen()&&complaints.open)make('p',e.message,c);}
 }
 complaints.addEventListener('toggle',()=>{if(complaints.open)loadComplaints();else c.replaceChildren();});
 const outreach=create('Check outreach history','Read-only check against Master Records. It does not reserve, approve, or send a message.');
 const f=make('form',undefined,outreach);
 const field=(title,name,type='text')=>{const label=make('label',title,f),input=make(type==='select'?'select':'input',undefined,label);input.name=name;input.required=true;input.maxLength=254;return input;};
 field('Campaign ID','campaignId');field('Prospect source record ID','sourceId');
 const channel=field('Channel','channel','select');
 for(const ch of ['email','phone','sms']){const o=make('option',ch,channel);o.value=ch;}
 field('Public business contact','recipient');
 const check=make('button','Check limits and prior contact',f);check.type='submit';check.className='button secondary';
 const notice=make('p',undefined,outreach);notice.setAttribute('role','status');
 f.onsubmit=async event=>{
  event.preventDefault();if(!isOpen())return;
  check.disabled=true;notice.textContent='Checking...';
  try{
   const values=Object.fromEntries(new FormData(f));
   const result=await api(scope+'/outreach/check',{...values,source:'recruitment-prospect',requestId:crypto.randomUUID()});
   if(isOpen()&&outreach.open)notice.textContent=(result.outcome||'No result').replaceAll('_',' ')+'. Nothing was sent.';
  }catch(e){if(isOpen()&&outreach.open)notice.textContent=e.message+'. Do not send.';}
  finally{check.disabled=false;}
 };
 new MutationObserver(()=>{
  if(!isOpen()){
    d.replaceChildren();c.replaceChildren();f.reset();notice.textContent='';
    day.open=complaints.open=outreach.open=false;
  }
 }).observe(workspace,{attributes:true,attributeFilter:['hidden']});
})();

export const workdeskScript = '('+function(){
  'use strict';
  const pane=document.getElementById('owner-workdesk');
  if(!pane)return;
  const endpoint='/api/owner/manager/workdesk';
  const el=(tag,parent,text)=>{const n=document.createElement(tag);if(text)n.textContent=text;parent.append(n);return n;};
  const report=el('p',pane);report.setAttribute('role','status');
  const brief=el('div',pane), inbox=el('div',pane), queue=el('div',pane);
  const control=(parent,label,run)=>{const b=el('button',parent,label);b.type='button';b.addEventListener('click',async()=>{b.disabled=true;try{await run();}catch(e){report.textContent=e.message;}finally{b.disabled=false;}});return b;};
  const when=s=>{if(!s)return '';const d=new Date(s);return s.length===10||!Number.isFinite(+d)?s:d.toLocaleString('en-US',{timeZone:'America/Los_Angeles',dateStyle:'medium',timeStyle:'short'});};
  let signedOut=false;
  const api=async(data)=>{if(signedOut)throw new Error('Signed out.');const r=await fetch(endpoint,{credentials:'same-origin',cache:'no-store',...(data?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)}:{})});const v=await r.json();if(signedOut)throw new Error('Signed out.');if(!r.ok)throw new Error(v.error||'Work Desk unavailable.');return v;};
  const field=(p,label,type='text')=>{const box=el('label',p,label);const f=el(type==='textarea'?'textarea':'input',box);if(type!=='textarea')f.type=type;return f;};
  function group(parent,title,section,render,empty){
    el('h3',parent,title);
    if(!section.available){el('p',parent,'Not available right now.');return;}
    if(!section.items.length){el('p',parent,empty);return;}
    const list=el('ul',parent);for(const row of section.items)el('li',list,render(row));
  }
  async function refresh(){
    const d=await api();brief.replaceChildren();queue.replaceChildren();
    group(brief,'Pending estimates',d.estimates,x=>[(x.customer||x.id),x.status==='sent'?'Awaiting customer':'Draft'].join(' · '),'No pending saved estimates.');
    group(brief,'Open follow-ups',d.followups,x=>[x.note,when(x.dueAt)].filter(Boolean).join(' · '),'No open follow-ups.');
    const appt=el('div',brief);
    control(brief,'Load upcoming appointments',async()=>{try{
      const r=await api({action:'appointments'});appt.replaceChildren();
      group(appt,'Appointments',{available:true,items:r.items},x=>[x.title,when(x.start)].filter(Boolean).join(' · '),'No appointments in the next two weeks.');
    }catch(e){appt.replaceChildren();el('p',appt,e.message);}});
    el('h3',queue,'Lead reply drafts');
    el('p',queue,'Approving saves your decision. This Work Desk does not send emails.');
    if(!d.drafts.available){el('p',queue,'The draft queue is unavailable.');return;}
    if(!d.drafts.items.length)el('p',queue,'No lead replies to review.');
    for(const e of d.drafts.items){
      const a=el('article',queue);el('h4',a,e.subject);
      el('p',a,e.status==='approved'?'Approved · not sent':e.status==='rejected'?'Rejected · not sent':'Waiting for your review');
      if(e.context){el('strong',a,'Customer request');const p=el('p',a,e.context);p.style.whiteSpace='pre-wrap';}
      const f=el('div',a);
      const to=field(f,'To','email'),subject=field(f,'Subject'),body=field(f,'Reply','textarea');
      body.rows=7; body.style.width='100%'; body.style.font='inherit';
      for(const [node,value] of [[to,e.recipient],[subject,e.subject],[body,e.body]])node.value=value;
      if(e.status!=='pending'){for(const node of [to,subject,body])node.readOnly=true;if(e.status==='approved')control(a,'Copy approved reply',async()=>{await navigator.clipboard.writeText(e.body);report.textContent='Reply copied. No email was sent.';});continue;}
      const buttons=el('div',a);buttons.className='input-grid';
      const values=()=>({recipient:to.value,subject:subject.value,body:body.value});
      const dirty=()=>Object.entries(values()).some(([key,value])=>value!==e[key]);
      control(buttons,'Save changes',async()=>{await api({action:'edit',id:e.id,revision:e.revision,...values()});await refresh();report.textContent='Draft changes saved.';});
      control(buttons,'Approve as shown',async()=>{if(dirty())throw new Error('Save your edits before approving.');await api({action:'approve',id:e.id,revision:e.revision});await refresh();report.textContent='Approved. No email was sent.';});
      control(buttons,'Reject',async()=>{await api({action:'reject',id:e.id,revision:e.revision});await refresh();report.textContent='Draft rejected.';});
    }
  }
  const toolbar=el('div',inbox);toolbar.className='input-grid';
  const incoming=el('div',inbox);
  for(const mailbox of ['gmail','outlook'])control(toolbar,mailbox==='gmail'?'Check Gmail':'Check Outlook',async()=>{
    const d=await api({action:'inbox',mailbox});incoming.replaceChildren();
    el('h3',incoming,'Recent business messages');
    if(!d.items.length)el('p',incoming,'No recent messages with a usable reply address.');
    for(const m of d.items){const a=el('article',incoming);el('h4',a,m.subject);el('p',a,m.from);el('p',a,m.preview);
      control(a,'Draft reply',async()=>{const r=await api({action:'create',mailbox,messageId:m.id});await refresh();report.textContent=r.duplicate?'This request already has a draft.':'Lead reply ready to review.';});
    }
    report.textContent='Inbox check complete. Choose a message to draft a reply.';
  });
  const manual=el('details',inbox);el('summary',manual,'Add a request from a call, text, or another inbox');
  const to=field(manual,'Customer email','email'),subject=field(manual,'Subject (optional)'),context=field(manual,'What the customer asked for','textarea');context.rows=3;context.style.width='100%';
  control(manual,'Create reply draft',async()=>{const r=await api({action:'create',recipient:to.value,subject:subject.value,context:context.value});await refresh();report.textContent=r.duplicate?'This request already has a draft.':'Lead reply ready to review.';if(!r.duplicate){to.value='';subject.value='';context.value='';}});
  let loaded=false;
  pane.addEventListener('toggle',()=>{if(!pane.open||loaded)return; loaded=true;refresh().catch(e=>{loaded=false;report.textContent=e.message;});});
  control(toolbar,'Refresh daily brief',async()=>{await refresh();report.textContent='Daily brief refreshed.';});
  document.addEventListener('superior-owner-signout',()=>{signedOut=true;pane.replaceChildren();el('p',pane,'Signed out.');});
}.toString()+')();';

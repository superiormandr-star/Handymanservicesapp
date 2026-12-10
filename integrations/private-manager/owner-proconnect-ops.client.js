(() => {
 const reportOnly=document.currentScript?.dataset.mode==='reports';
 const root=document.querySelector('main');
 if(!root||document.getElementById('private-proconnect-ops'))return;
 const add=(tag,value,parent=root)=>{const e=document.createElement(tag);if(value)e.textContent=value;parent.append(e);return e;};
 const pane=add('details','');pane.id='private-proconnect-ops';pane.style.cssText='margin:1rem 0;padding:1rem;border:1px solid #9dacbf;border-radius:.65rem';
 add('summary','Superior ProConnect Operations',pane);
 add('p',reportOnly?'Read private operational summaries and daily reports.':'Review job screening and operational issues through the private Manager. This panel cannot publish jobs, change memberships, or make payments.',pane);
 const link=add('a','Open full owner operations workspace',pane);
 link.href='https://superior-proconnect-2.superiormandr.workers.dev/'+(reportOnly?'owner-daily-operations':'proconnect-admin-operations.html');link.target='_blank';link.rel='noopener noreferrer';
 const status=add('p','',pane);status.setAttribute('role','status');
 const refresh=add('button','Refresh ProConnect',pane);refresh.type='button';
 const overview=add('div','',pane), jobs=add('div','',pane), daily=add('div','',pane);
 let version=0, aborted=false;
 const words={pending:'Pending',reviewed:'Screened',needs_info:'More information needed',screening_failed:'Screening unavailable',
  membership_required:'Verified membership required',published:'Published',rejected:'Rejected'};
 async function ask(action,extra){
  const response=await fetch('/api/admin/business-manager',{method:'POST',credentials:'same-origin',redirect:'error',
    headers:{'content-type':'application/json'},body:JSON.stringify({action,...extra})});
  const out=await response.json();
  if(!response.ok)throw Error(out.error||'ProConnect did not respond.');
  return out;
 }
 document.addEventListener('superior-owner-signout',()=>{
  aborted=true;version++;overview.replaceChildren();jobs.replaceChildren();daily.replaceChildren();status.textContent='';pane.open=false;
 });
 window.addEventListener('pagehide',()=>{version++;overview.replaceChildren();jobs.replaceChildren();daily.replaceChildren();});
 async function load(){
  if(aborted||!pane.open)return;
  const attempt=++version;refresh.disabled=true;status.textContent='Checking ProConnect…';
  overview.replaceChildren();jobs.replaceChildren();daily.replaceChildren();
  try{
   const [{report},{jobs:rows}]=await Promise.all([ask('proconnect-admin-overview'),reportOnly?Promise.resolve({jobs:[]}):ask('proconnect-admin-queue')]);
   if(attempt!==version||aborted||!pane.open)return;
   const t=Number.isInteger(report.packageCoverage?.identifiedSlots)&&Number.isInteger(report.packageCoverage?.expectedSlots)?
     report.packageCoverage.identifiedSlots+' of '+report.packageCoverage.expectedSlots+' package keys identified.':'Package coverage unavailable.';
   add('p',t+' This does not verify live billing.',overview);
   const flags=add('ul','',overview);
   for(const i of report.issues||[])add('li',i.title+(i.count===null?'':' ('+i.count+')')+'. '+i.detail,flags);
   if(!reportOnly)add('h3','Job screening queue',jobs);
   if(!reportOnly&&!rows.length)add('p','No jobs reported.',jobs);
   const list=add('ul','',jobs);
   for(const j of rows){
    const item=add('li',j.title+' · '+(words[j.state]||'Review'),list);
    if(!['pending','screening_failed','needs_info'].includes(j.state))continue;
    const a=add('button','Run assessment',item);a.type='button';
    a.addEventListener('click',async()=>{
     if(aborted||attempt!==version)return;
     a.disabled=true;
     try{
      const {job}=await ask('proconnect-admin-assess',{jobId:j.id,version:j.version});
      if(aborted||attempt!==version)return;
      await load();
      status.textContent=(words[job.state]||'Review updated')+'. This did not publish the job.';
     }catch(e){if(!aborted&&attempt===version){status.textContent=e.message;a.disabled=false;}}
    });
   }
   status.textContent='Verified through the ProConnect service connection.';
   try{
    const {reports}=await ask('proconnect-admin-daily');
    if(attempt!==version||aborted||!pane.open)return;
    const latest=reports?.[0];
    add('h3','Latest daily report',daily);
    if(!latest)add('p','No daily report is available.',daily);
    else{
      add('p',latest.date+' · '+(latest.alerts?.length||0)+' alert categories',daily);
      const entries=add('ul','',daily);
      for(const issue of latest.alerts||[])add('li',(issue.code||'').replaceAll('-',' ')+(issue.count==null?'':' · '+issue.count),entries);
      if(latest.unavailableSources?.length)add('p',latest.unavailableSources.length+' sources unavailable. That does not mean zero activity.',daily);
    }
   }catch{if(attempt===version&&!aborted)add('p','Daily reports aren’t connected yet.',daily);}
  }catch(e){if(attempt===version&&!aborted)status.textContent=e.message;}
  finally{if(attempt===version)refresh.disabled=false;}
 }
 pane.addEventListener('toggle',()=>{if(pane.open)load();else{version++;overview.replaceChildren();jobs.replaceChildren();daily.replaceChildren();status.textContent='';refresh.disabled=false;}});
 refresh.addEventListener('click',load);
})();

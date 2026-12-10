'use strict';
const area=document.getElementById('daily-results');
const status=document.getElementById('daily-status');
const control=document.getElementById('daily-refresh');
const labels={members:'Membership records',billing:'Billing history',renewals:'Renewals',credits:'Credits',revenue:'Verified revenue',jobScreening:'Job screening',screeningRisk:'Screening risk',jobs:'Jobs',estimates:'Estimates',ratings:'Ratings',complaints:'Complaints',assigned:'Assignments'};
const words=s=>labels[s]||String(s).replace(/([a-z])([A-Z])/g,'$1 $2').replace(/-/g,' ');
const add=(parent,tag,text)=>{const el=document.createElement(tag);el.textContent=text;parent.appendChild(el);return el;};
async function load(method='GET'){
 control.disabled=true;status.textContent='Checking reports…';
 try{
  const response=await fetch('/api/owner/daily-operations',{method,cache:'no-store',headers:{'x-spc2-session':'1'}});
  const data=await response.json();
  if(!response.ok)throw new Error(data.error||'Unable to load reports.');
  area.replaceChildren();
  status.textContent=data.reports.length?'':'No report has been saved yet.';
  for(const item of data.reports){
   const section=add(area,'article','');
   add(section,'h2',item.date);
   if(item.alerts.length){
    const list=add(section,'ul','');
    for(const alert of item.alerts)add(list,'li',words(alert.code)+(alert.count===null?'':': '+alert.count));
   }else add(section,'p','No alerts from the sources checked.');
   if(item.unavailableSources.length)add(section,'p','Not available for this report: '+item.unavailableSources.map(words).join(', ')+'.');
  }
 }catch(error){status.textContent=error.message;}
 finally{control.disabled=false;}
}
control.addEventListener('click',()=>load('POST'));load();

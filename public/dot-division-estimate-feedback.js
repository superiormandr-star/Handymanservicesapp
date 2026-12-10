'use strict';
(() => {
 const endpoint='/api/dot/estimate-feedback/division/';
 const node=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
 const listing=async(path,headers)=>{
  const res=await fetch(endpoint+path,{headers,cache:'no-store',redirect:'error'});
  if(!res.ok)throw Error(res.status===503?'Estimate feedback is unavailable.':'This private estimate view could not be opened.');
  const body=await res.json();
  if(!Array.isArray(body.estimates))throw Error('Estimate information could not be verified.');
  return body.estimates;
 };
 const render=(target,rows,role,getKey)=>{
  target.replaceChildren();
  if(!rows.length){target.append(node('p','There are no verified estimate records available for feedback.'));return;}
  for(const row of rows){
   const card=node('article');
   const lane=row.division==='automotive'?'Automotive':'Construction Site A';
   card.append(node('h3',lane+' estimate · '+row.id.slice(0,8)));
   const parsed=Date.parse(row.verifiedAt);
   if(Number.isFinite(parsed))card.append(node('p','Verified '+new Date(parsed).toLocaleString()));
   window.dotEstimateFeedback?.mount(card,{estimateId:row.id,role,getKey,division:true});
   target.append(card);
  }
 };
 window.dotDivisionFeedback={
  mountCustomer(target,jobId,getKey){
   const top=node('details'),summary=node('summary','Site A or Automotive estimate feedback'),results=node('div'),status=node('p');
   status.setAttribute('role','status');
   top.append(summary,status,results);target.append(top);
   top.addEventListener('toggle',async()=>{
    if(!top.open)return;
    const key=getKey();if(!key)return;
    status.textContent='Loading verified estimates…';
    try{
     const rows=await listing('customer/'+encodeURIComponent(jobId),{'x-customer-key':key});
     if(!top.isConnected||getKey()!==key)return;
     render(results,rows,'customer',getKey);status.textContent='';
    }catch(err){if(top.isConnected&&getKey()===key)status.textContent=err.message;}
   });
  }
 };
 const byId=id=>document.getElementById(id), form=byId('division-feedback-login');
 if(!form)return;
 const keyInput=byId('division-feedback-key'),status=byId('division-feedback-status'),results=byId('division-feedback-results'),clearButton=byId('division-feedback-clear');
 let key='',epoch=0;
 const getKey=()=>key;
 const clear=()=>{epoch++;key='';results.replaceChildren();keyInput.value='';status.textContent='';clearButton.hidden=true;};
 window.addEventListener('pagehide',clear);clearButton.addEventListener('click',()=>{clear();keyInput.focus();});
 form.addEventListener('submit',async event=>{
  event.preventDefault();
  key=keyInput.value.trim();keyInput.value='';
  const now=++epoch;
  results.replaceChildren();clearButton.hidden=false;
  if(!/^[a-f0-9]{64}$/.test(key)){key='';status.textContent='Enter a valid professional access key.';return;}
  status.textContent='Loading verified estimates…';
  try{
   const rows=await listing('professional',{'x-pro-token':key});
   if(epoch!==now)return;
   render(results,rows,'professional',getKey);status.textContent='';
  }catch(err){if(epoch===now){key='';status.textContent=err.message;}}
 });
})();

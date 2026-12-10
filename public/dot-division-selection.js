'use strict';
(() => {
 const existing=document.getElementById('customer-job-bids');
 if(!existing)return;
 const panel=document.createElement('section');
 panel.hidden=true;
 existing.after(panel);
 const e=(name,text)=>{const n=document.createElement(name);if(text!==undefined)n.textContent=text;return n;};
 const privateLink=()=>location.hash.match(/^#my-job\/([a-f0-9-]{36})\/([a-f0-9]{64})$/);
 const usd=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
 let generation=0;
 async function request(m,action='',data){
  const res=await fetch('/api/dot/division-estimates/jobs/'+m[1]+action,{method:data?'POST':'GET',
   cache:'no-store',redirect:'error',headers:{'x-customer-key':m[2],...(data?{'Content-Type':'application/json'}:{})},
   body:data?JSON.stringify(data):undefined});
  return {ok:res.ok,status:res.status,data:await res.json()};
 }
 async function render(){
  const mine=++generation;
  const m=privateLink();
  panel.replaceChildren();panel.hidden=true;
  if(!m)return;
  let view;
  try{view=await request(m);}catch{return;}
  if(!view.ok||mine!==generation||location.hash!==m[0])return;
  const state=view.data;
  panel.hidden=false;
  const title=state.division==='site-a'?'Site A handyman':'Automotive';
  const status=e('p');status.setAttribute('role','status');
  panel.append(e('h3',title+' estimates'),status);
  if(!state.estimates.length)panel.append(e('p','No verified, complete estimates are available to select.'));
  const action=(label,path,body,confirmation)=>{
   const button=e('button',label);button.type='button';
   button.onclick=async()=>{
    if(!window.confirm(confirmation)||mine!==generation||location.hash!==m[0])return;
    button.disabled=true;
    try{
     const result=await request(m,path,body);
     if(mine!==generation)return;
     if(!result.ok)throw new Error(result.data.error);
     await render();
    }catch(err){if(mine===generation){status.textContent=err.message;button.disabled=false;}}
   };
   return button;
  };
  for(const offer of state.estimates){
   const card=e('article');
   card.append(e('h4',offer.professional),e('p',offer.scope),e('p','Estimate: '+usd.format(offer.totalCents/100)));
   if(state.selectedBidId===offer.id)card.append(e('p','Selected. Only this professional may access your private contact information.'));
   else if(state.state==='open'&&!state.selectedBidId)card.append(action('Select this estimate','/select',
    {bidId:offer.id,confirmContactRelease:true},'Select this estimate and share your private contact information only with this professional?'));
   panel.append(card);
  }
  if(state.canAuthorizeFourth)panel.append(action('Authorize one additional estimate','/fourth',{approveFourth:true},'Authorize exactly one additional estimate for this job?'));
 }
 window.addEventListener('hashchange',render);
 document.getElementById('customer-job-refresh')?.addEventListener('click',render);
 render();
})();

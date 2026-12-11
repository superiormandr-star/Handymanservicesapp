(() => {
 const anchor=document.getElementById('customer-job-summary');
 if(!anchor)return;
 const panel=document.createElement('section');panel.hidden=true;anchor.after(panel);
 const make=(tag,value)=>{const e=document.createElement(tag);if(value)e.textContent=value;return e;};
 const money=c=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(c/100);
 async function render(){
  panel.replaceChildren();panel.hidden=true;
  const fragment=location.hash, match=fragment.match(/^#my-job\/([a-f0-9-]{36})\/([a-f0-9]{64})$/);
  if(!match)return;
  const root='/api/site-a/customer/'+match[1], headers={'x-customer-key':match[2]};
  try{
   const r=await fetch(root,{headers,cache:'no-store',redirect:'error'});
   if(!r.ok||location.hash!==fragment)return;
   const result=await r.json();if(location.hash!==fragment)return;
   panel.hidden=false;panel.append(make('h3','Site A estimates'));
   if(!result.estimates.length)panel.append(make('p','No estimates received yet.'));
   for(const e of result.estimates){
    const card=make('article');card.append(make('h4',e.businessName),make('p',money(e.amountCents)),make('p',e.scope),make('p',e.materials));panel.append(card);
    if(e.id===result.selectedEstimateId)card.append(make('p','Selected'));
    if(!result.canSelect)continue;
    const action=make('button','Choose this professional');action.type='button';card.append(action);
    action.onclick=async()=>{
     if(location.hash!==fragment||!window.confirm('Share your contact details with this professional only?'))return;
     action.disabled=true;
     try{
      const res=await fetch(root+'/select',{method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify({estimateId:e.id})});
      if(location.hash!==fragment)return;
      if(!res.ok)throw Error((await res.json()).error);
      await render();
     }catch(err){card.append(make('p',err.message||'Could not select this estimate.'));action.disabled=false;}
    };
   }
  }catch{}
 }
 window.addEventListener('hashchange',render);
 document.getElementById('customer-job-refresh')?.addEventListener('click',render);
 render();
})();

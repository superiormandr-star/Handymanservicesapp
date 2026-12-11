(() => {
 const by=id=>document.getElementById(id),board=by('site-a-board'),history=by('site-a-history'),status=by('site-a-status'),form=by('site-a-login'),signout=by('site-a-signout');
 let key='',generation=0;
 const node=(tag,value)=>{const el=document.createElement(tag);if(value)el.textContent=value;return el;};
 const money=c=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(c/100);
 const field=(parent,name,label,tag='input')=>{const wrapper=node('label',label+' '),el=node(tag);el.name=name;el.required=true;wrapper.append(el);parent.append(wrapper);return el;};
 async function call(path,body){
  const current=generation;
  const r=await fetch('/api/site-a'+path,{cache:'no-store',redirect:'error',method:body?'POST':'GET',
   headers:{'x-membership-key':key,...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
  if(current!==generation)throw new DOMException('Session ended','AbortError');
  const data=await r.json();if(!r.ok)throw Error(data.error||'Site A request did not complete.');return data;
 }
 function error(e){if(e.name!=='AbortError')status.textContent=e.message;}
 async function load(){
  const [data,submitted]=await Promise.all([call('/board'),call('/my-estimates')]);
  board.replaceChildren(node('h2',data.plan+' board'),node('p',data.remaining+' of 7 included estimates left this billing cycle.'));
  if(data.remaining===0){
   const separate=node('p','You’ve used all seven included estimates. For minimal-complexity Site A work, you can order a separate estimate. This does not reload your board allowance. ');
   const link=node('a','See the $18 Site A standalone estimate');link.href='/#site-a-standalone-estimate';
   separate.append(link);board.append(separate);
  }
  history.replaceChildren(node('h2','My submitted estimates'));
  if(!data.jobs.length)board.append(node('p','No open jobs on this board.'));
  for(const job of data.jobs){
   const card=node('article');card.className='card';
   card.append(node('h3',job.title),node('p',job.city+' · Reviewed project value '+money(job.valueCents)),node('p',job.scope));
   const edit=node('details');edit.append(node('summary','Prepare an estimate'));
   const est=node('form');edit.append(est);card.append(edit);
   field(est,'scope','Scope','textarea').maxLength=1200;field(est,'materials','Materials','textarea').maxLength=800;
   field(est,'amount','Total price in dollars').inputMode='decimal';field(est,'signature','Signature').maxLength=100;
   const check=field(est,'lawful','I confirm I’m legally allowed to estimate and perform this work where the job is located.');check.type='checkbox';
   const send=node('button','Submit estimate');send.type='submit';send.disabled=data.remaining<=0;est.append(send);
   est.onsubmit=async e=>{
    e.preventDefault();const d=Object.fromEntries(new FormData(est));
    if(!/^\d{1,5}(?:\.\d{1,2})?$/.test(d.amount)){status.textContent='Enter a price in dollars and cents.';return;}
    send.disabled=true;
    try{await call('/board/'+job.id+'/estimate',{scope:d.scope,materials:d.materials,signature:d.signature,amountCents:Math.round(Number(d.amount)*100),lawfulWork:check.checked});
     await load();status.textContent='Estimate submitted; one included estimate used.';}
    catch(err){error(err);}finally{send.disabled=false;}
   };
   board.append(card);
  }
  for(const row of submitted.estimates){
   const item=node('p',row.title+' · '+money(row.amountCents));history.append(item);
   if(row.selected){
    const contact=node('button','Show contact selected by customer');contact.type='button';item.append(contact);
    contact.onclick=async()=>{try{const {contact:who}=await call('/contact/'+row.jobId);contact.replaceWith(node('span',[who.name,who.phone,who.email,who.address].filter(Boolean).join(' · ')));}catch(e){error(e);}};
   }
  }
 }
 signout.onclick=()=>{++generation;key='';board.replaceChildren();history.replaceChildren();status.textContent='Signed out.';signout.hidden=true;form.hidden=false;form.reset();};
 form.onsubmit=async e=>{
  e.preventDefault();++generation;key=form.elements.key.value.trim();form.reset();
  try{await load();form.hidden=true;signout.hidden=false;status.textContent='Your board is open.';}catch(e){error(e);}
 };
})();

(() => {
 const $=id=>document.getElementById(id);
 const tell=msg=>{$('review-status').textContent=msg;};
 async function call(path,body) {
   const res=await fetch('/api/dot/contractor/owner/'+path,{credentials:'same-origin',method:body?'POST':'GET',
     headers:{'x-spc2-session':'1',...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
   const result=await res.json();
   if(!res.ok)throw Error(result.error||'Unable to save.');
   return result;
 }
 async function load(){
   const {applications}=await call('applications');
   $('review-body').hidden=false;
   $('applications').replaceChildren(...applications.map(a=>{
     const li=document.createElement('li'), btn=document.createElement('button');btn.type='button';
     btn.textContent=a.business+' · license '+a.license_no+' · '+a.review_state;
     btn.onclick=()=>{$('license').elements.contractorId.value=a.id;};
     li.append(btn);return li;
   }));
 }
 $('load-applications').onclick=()=>load().catch(e=>tell(e.message));
 $('license').onsubmit=async e=>{
   e.preventDefault();
   const d=Object.fromEntries(new FormData(e.currentTarget));
   const validUntil=d.date?Math.floor(Date.parse(d.date+'T00:00:00Z')/1000)+86400:null;
   try{await call('license',{contractorId:d.contractorId,decision:d.decision,validUntil,note:d.note,
     scopes:d.scopes.split(',').map(c=>c.toUpperCase().replace(/[^A-Z0-9]/g,'')).filter(Boolean)});tell('License decision saved.');await load();}
   catch(err){tell(err.message);}
 };
 $('route').onsubmit=async e=>{
   e.preventDefault();
   const d=Object.fromEntries(new FormData(e.currentTarget));
   if(!/^\d{1,8}(?:\.\d{1,2})?$/.test(d.value.trim())){tell('Enter a valid dollar amount.');return;}
   const [whole,decimal='']=d.value.trim().split('.');
   try{await call('route',{jobId:d.jobId,tier:d.tier,projectValueCents:Number(whole)*100+Number(decimal.padEnd(2,'0')),
     licenseScope:(d.licenseScope||'').toUpperCase().replace(/[^A-Z0-9]/g,''),title:d.title,city:d.city,scope:d.scope,privacyReviewed:d.privacy==='on'});tell('Job routed.');}
   catch(err){tell(err.message);}
 };
 load().catch(e=>tell(e.message));
})();

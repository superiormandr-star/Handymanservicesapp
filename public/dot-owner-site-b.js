(() => {
  const by=id=>document.getElementById(id);
  const panel=by('owner-site-b'),list=by('owner-site-b-list'),status=by('owner-site-b-status'),workspace=by('workspace');
  if(!panel||!list||!status||!workspace)return;
  let revision=0;
  const make=(tag,label)=>{const node=document.createElement(tag);if(label)node.textContent=label;return node;};
  const field=(form,title,name,tag='input')=>{
    const label=make('label',title+' '),input=make(tag);
    input.name=name;label.append(input);form.append(label);return input;
  };
  async function request(action,body){
    const r=await fetch('/api/dot/contractor/owner/'+action,{
      credentials:'same-origin',cache:'no-store',redirect:'error',method:body?'POST':'GET',
      headers:body?{'content-type':'application/json','x-spc2-session':'1'}:{},body:body?JSON.stringify(body):undefined
    });
    const data=await r.json();
    if(!r.ok)throw Error(data.error||'Could not open the license review.');
    return data;
  }
  function render(app){
    const item=make('article'),form=make('form');
    item.append(make('h3',app.business),make('p','License '+app.license_no+' · '+app.review_state));
    const decision=field(form,'Decision','decision','select');
    for(const [value,label] of [['approve','Approve verified license'],['reject','Reject application']]){
      const option=make('option',label);option.value=value;decision.append(option);
    }
    const expiry=field(form,'Last valid date (California time)','expiry');expiry.type='date';
    const scopes=field(form,'Verified classifications, separated by commas','scopes');scopes.maxLength=150;scopes.placeholder='B, C10';
    const note=field(form,'Note to the applicant','note','textarea');note.required=true;note.minLength=3;note.maxLength=500;
    const button=make('button','Save license decision');button.type='submit';form.append(button);
    function required(){expiry.required=scopes.required=decision.value==='approve';}
    decision.addEventListener('change',required);required();
    form.addEventListener('submit',async e=>{
      e.preventDefault();const attempt=revision;
      if(!panel.open||workspace.hidden||!window.confirm('Save this license decision for '+app.business+'?'))return;
      button.disabled=true;
      try{
        const body={contractorId:app.id,decision:decision.value,note:note.value.trim()};
        if(body.decision==='approve'){
          // California is always UTC-7 or UTC-8. Neutral noon UTC finds the offset for this date.
          const noon=new Date(expiry.value+'T12:00:00Z');
          const offset=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',timeZoneName:'longOffset'}).formatToParts(noon).find(p=>p.type==='timeZoneName')?.value.slice(3);
          body.validUntil=Math.floor(Date.parse(expiry.value+'T23:59:59'+offset)/1000)+1;
          body.scopes=scopes.value.split(/[\s,]+/).filter(Boolean).map(x=>x.toUpperCase());
        }
        await request('license',body);
        if(attempt===revision)await load('License decision saved.');
      }catch(err){if(attempt===revision)status.textContent=err.message;}
      finally{button.disabled=false;}
    });
    item.append(form);return item;
  }
  async function load(message=''){
    const current=++revision;list.replaceChildren();status.textContent='Loading Site B applications…';
    try{
      const {applications}=await request('applications');
      if(current!==revision||!panel.open||workspace.hidden)return;
      for(const app of applications||[])list.append(render(app));
      status.textContent=message||((applications||[]).length?'Applications loaded.':'No Site B applications yet.');
    }catch(err){if(current===revision)status.textContent=err.message;}
  }
  by('owner-site-b-refresh').addEventListener('click',()=>load());
  panel.addEventListener('toggle',()=>{if(!panel.open){++revision;list.replaceChildren();status.textContent='';}});
  new MutationObserver(()=>{if(workspace.hidden){++revision;panel.open=false;list.replaceChildren();status.textContent='';}}).observe(workspace,{attributes:true,attributeFilter:['hidden']});
})();

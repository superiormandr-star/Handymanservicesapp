(() => {
  'use strict';
  const endpoint='/api/dot-business-management/intake';
  const el=id=>document.getElementById(id);
  const form=el('intake'), records=el('records'), panel=el('items'), signin=el('signin'), reload=el('reload');
  const status=text=>{el('status').textContent=text;};
  const showOwner = allowed => {
    form.hidden=!allowed;
    records.hidden=!allowed;
    signin.hidden=allowed;
    if(!allowed) panel.replaceChildren();
  };
  let draftId, draftFields;
  const states={requested:'Requested',reviewed:'Reviewed',closed:'Closed'};
  async function api(method='GET',data,id=''){
    const headers = {};
    if(method!=='GET'){
      headers['content-type']='application/json';
      headers['x-spc2-session']='1';
    }
    const response=await fetch(endpoint+(id?'/'+encodeURIComponent(id):''),{
      method,credentials:'same-origin',cache:'no-store',headers,body:data ? JSON.stringify(data) : undefined
    });
    if(response.status===401) {
      showOwner(false);
      throw new Error('Sign in through the owner console, then return here.');
    }
    let parsed;
    try{parsed=await response.json();}catch{throw new Error('The intake workspace is unavailable.');}
    if(!response.ok) throw new Error(parsed.error||'The intake request could not be completed.');
    return parsed;
  }
  const node=(tag,text)=>{const newNode=document.createElement(tag);newNode.textContent=text;return newNode;};
  function render(items){
    panel.replaceChildren();
    if(!items.length) panel.append(node('p','No onboarding requests recorded.'));
    for(const item of items) {
      const record=node('article','');record.className='record';
      record.append(node('h3',item.business),node('p',item.requested_scope),node('p',states[item.status]??'Unknown'));
      if(item.status==='requested') addButton(record,item.id,'reviewed','Mark reviewed');
      if(item.status!=='closed') addButton(record,item.id,'closed','Close intake');
      panel.append(record);
    }
  }
  function addButton(record,id,next,label){
    const button=node('button',label);button.type='button';button.className='button';
    button.addEventListener('click',async()=>{
      if(next==='closed' && !window.confirm('Close this intake? It cannot be reopened here.')) return;
      button.disabled=true;
      try {await api('PATCH',{status:next},id);await refresh('Intake updated.');}
      catch(error){status(error.message);}
      finally {button.disabled=false;}
    });
    record.append(button);
  }
  async function refresh(message='Owner access verified.'){
    reload.hidden=true;
    try{
      const {items}=await api();
      render(items);
      showOwner(true);
      status(message);
    }catch(error){status(error.message);reload.hidden=false;}
  }
  reload.addEventListener('click',()=>refresh());
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    const fields={business:el('business').value.trim(),scope:el('scope').value.trim()};
    const fingerprint=JSON.stringify(fields);
    if(!draftId || draftFields!==fingerprint) {draftId=crypto.randomUUID();draftFields=fingerprint;}
    const button=form.querySelector('button[type="submit"]');
    button.disabled=true;
    try {
      await api('POST',{requestId:draftId,...fields});
      form.reset();draftId=undefined;draftFields=undefined;
      await refresh('Intake saved. No service was activated.');
    }catch(error){status(error.message);}
    finally {button.disabled=false;}
  });
  refresh();
})();

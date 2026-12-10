(() => {
  const $=id=>document.getElementById(id);
  let key='';
  const endpoint='/api/dot/contractor';
  const status=message=>{$('contractor-status').textContent=message};
  const draftKey=event=>event.preventDefault();
  const element=(tag,contents)=>{
    const node=document.createElement(tag);
    if(contents)node.textContent=contents;
    return node;
  };
  const money=cents=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100);
  async function api(path,data) {
    const headers=key?{'x-contractor-key':key}:{};
    if(data)headers['content-type']='application/json';
    const response=await fetch(endpoint+path,{credentials:'omit',headers,method:data?'POST':'GET',body:data?JSON.stringify(data):undefined});
    const result=await response.json();
    if(!response.ok)throw Error(result.error||'Request did not complete.');
    return result;
  }
  function erase(){
    key='';
    $('contractor-signin').reset();
    $('contractor-jobs').replaceChildren();
    $('contractor-dashboard').hidden=true;
    $('contractor-entry').hidden=false;
  }
  async function account(){
    const data=await api('/account');
    $('contractor-entry').hidden=true;
    $('contractor-dashboard').hidden=false;
    $('contractor-business').textContent=data.business;
    $('contractor-review').textContent=data.licenseCurrent?(data.tiers.length?'Choose an active board.':'License verified. No active Contractor memberships.'):'Application: '+data.state+(data.reviewNote?' · '+data.reviewNote:'');
    $('contractor-reconsider').hidden=data.state!=='rejected';
    $('contractor-boards').replaceChildren();
    for(const tier of data.tiers){
      const button=element('button','Open '+tier.replace('contractor-','Contractor ')+' board');
      button.type='button';
      button.addEventListener('click',async()=>{try{await board(tier);status('Board loaded.');}catch(e){status(e.message);}});
      $('contractor-boards').append(button);
    }
  }
  async function board(tier){
    const {jobs}=await api('/board/'+tier);
    $('contractor-jobs').replaceChildren();
    if(!jobs.length)$('contractor-jobs').append(element('p','No eligible open jobs on this board.'));
    for(const job of jobs){
      const card=element('article');
      card.append(element('h3',job.title),element('p',job.city+' · '+money(job.projectValueCents)+' project value'),element('p',job.scope));
      const offer=element('button','Prepare estimate');offer.type='button';card.append(offer);
      offer.addEventListener('click',()=>{offer.replaceWith(estimateForm(tier,job,card));},{once:true});
      $('contractor-jobs').append(card);
    }
  }
  function cents(v){
    if(!/^\d{1,8}(?:\.\d{1,2})?$/.test(String(v)))throw Error('Enter a dollar amount with no more than two decimal places.');
    const [whole,fraction='']=String(v).split('.');
    return Number(whole)*100+Number(fraction.padEnd(2,'0'));
  }
  function estimateForm(tier,job,card){
    const form=element('form');
    const control=(label,name,tag='input')=>{
      const wrap=element('label',label+' '), input=element(tag);
      input.name=name;input.required=true;
      wrap.append(input);form.append(wrap);return input;
    };
    const total=control('Total in USD','total');
    total.inputMode='decimal';
    control('Scope','scope','textarea').maxLength=2000;
    control('Materials','materials','textarea').maxLength=1500;
    control('Type your signature','signedBy').maxLength=100;
    if(tier==='contractor-3')control('Line items (one per line, description | dollars)','items','textarea').maxLength=4500;
    control('I approve this signature and estimate','consent').type='checkbox';
    const submit=element('button','Submit signed estimate');form.append(submit);
    form.addEventListener('submit',async event=>{
      draftKey(event);submit.disabled=true;
      try{
        const data=Object.fromEntries(new FormData(form));
        const lineItems=data.items?data.items.trim().split('\n').map(line=>{
          const i=line.lastIndexOf('|');
          if(i<1)throw Error('Use description | dollars for each line.');
          return {label:line.slice(0,i).trim(),cents:cents(line.slice(i+1).trim())};
        }):[];
        await api('/board/'+tier+'/'+job.id+'/estimates',{scope:data.scope,materials:data.materials,signedBy:data.signedBy,totalCents:cents(data.total),signatureConsent:data.consent==='on',lineItems});
        form.remove();
        card.append(element('p','Signed estimate submitted.'));
        status('Your estimate is saved.');
      }catch(e){status(e.message);submit.disabled=false;}
    });
    return form;
  }
  $('contractor-apply').addEventListener('submit',async event=>{
    event.preventDefault();
    if(event.currentTarget.elements.providerType.value==='handyman'){
      status('Handyman providers apply through Construction Site A. Use the Handyman Services link above.');return;
    }
    const button=event.currentTarget.querySelector('button');button.disabled=true;
    try{
      const data=await api('/apply',Object.fromEntries(new FormData(event.currentTarget)));
      $('contractor-key-label').hidden=false;
      $('new-contractor-key').hidden=false;
      $('new-contractor-key').value=data.accessKey;
      event.target.reset();status('Application saved for review. Save your private key.');
    }catch(e){status(e.message);}finally{button.disabled=false;}
  });
  $('contractor-signin').addEventListener('submit',async event=>{
    event.preventDefault();key=event.currentTarget.elements.key.value.trim();
    try{await account();$('new-contractor-key').value='';$('new-contractor-key').hidden=true;$('contractor-key-label').hidden=true;status('Signed in.');}
    catch(e){erase();status(e.message);}
  });
  $('contractor-estimates').addEventListener('click',async()=>{
    try{
      const {estimates}=await api('/estimates');
      const target=$('contractor-jobs');
      target.replaceChildren(element('h3','My submitted estimates'));
      if(!estimates.length)target.append(element('p','No estimates submitted.'));
      for(const item of estimates){
        const card=element('article');
        card.append(element('p',item.title+' · '+money(item.totalCents)+(item.selected?' · Selected':'')));
        if(item.selected){
          const reveal=element('button','Show customer contact');reveal.type='button';
          reveal.onclick=async()=>{
            try{
              const {contact}=await api('/contact/'+item.jobId);
              reveal.replaceWith(element('p',[contact.name,contact.email,contact.phone,contact.address].filter(Boolean).join(' · ')));
            }catch(e){status(e.message);}
          };
          card.append(reveal);
        }
        target.append(card);
      }
    }catch(e){status(e.message);}
  });
  $('contractor-logout').addEventListener('click',()=>{erase();status('Signed out.');});
  $('contractor-reconsider').addEventListener('submit',async event=>{
    event.preventDefault();const form=event.currentTarget;
    try{await api('/reconsider',Object.fromEntries(new FormData(form)));form.reset();await account();status('Reconsideration requested.');}
    catch(e){status(e.message);}
  });
})();

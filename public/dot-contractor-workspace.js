import { calculateContractorWorksheet, CONTRACTOR_PACKAGES as specs } from './dot-contractor-estimate.mjs';

(() => {
  const $=id=>document.getElementById(id);
  const endpoint='/api/dot/contractor';
  const open=document.body.dataset.siteBOpen==='1';
  const C1='contractor-contractor1',C3='contractor-contractor3';
  let key='', epoch=0;
  const status=message=>{$('contractor-status').textContent=message};
  const element=(tag,value)=>{
    const item=document.createElement(tag);
    if(value!=null)item.textContent=value;
    return item;
  };
  const money=cents=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100);
  const whole=cents=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:0}).format(cents/100);
  const localDate=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
  const date=value=>{const d=new Date(value);return value&&Number.isFinite(d.getTime())?localDate.format(d):null;};
  const outOfDate=()=>new DOMException('Workspace session changed.','AbortError');
  const error=err=>{if(err.name!=='AbortError')status(err.message);};
  async function api(path,data,session=epoch) {
    const headers=key?{'x-contractor-key':key}:{};
    if(data)headers['content-type']='application/json';
    const response=await fetch(endpoint+path,{credentials:'omit',headers,method:data?'POST':'GET',body:data?JSON.stringify(data):undefined});
    if(session!==epoch)throw outOfDate();
    const result=await response.json();
    if(session!==epoch)throw outOfDate();
    if(!response.ok)throw Error(result.error||'Request did not complete.');
    return result;
  }
  function renderPackages(data){
    const active=new Set((data?.accountEligible??data?.licenseCurrent)&&Array.isArray(data.tiers)?data.tiers:[]);
    const allowances=Array.isArray(data?.allowances)?data.allowances:[];
    const target=$('contractor-packages');
    target.replaceChildren();
    for(const [tier,spec] of Object.entries(specs)){
      const card=element('article');card.className='contractor-package';
      const h=element('h3',spec.label);
      const price=element('p');price.append(element('strong',whole(spec.price)),document.createTextNode(' / month'));
      const list=element('ul');
      for(const feature of ['Maximum total project value: '+whole(spec.cap)+' per project',spec.estimates+' per monthly billing period',...spec.features,'Access to this membership’s private construction board only',tier===C3?'Customer-facing itemized costs; optional schedule and signed scope':'Customer-facing non-itemized total, signed scope and materials; worksheet rows remain private','Viewing jobs and downloading drafts do not consume an estimate; submitting a signed estimate uses one allowance','No public works, formal bid packages, engineering or guaranteed jobs','After the included allowance is exhausted, buy one separate estimate for '+(tier===C1?'$175':tier===C3?'$1,000':'$500')+'; this does not replenish monthly credits','Allowance renews with the next verified paid billing cycle; cancellation preserves access through the paid period; refunds revoke the affected paid access'])list.append(element('li',feature));
      const allowance=active.has(tier)?allowances.find(a=>a.tier===tier&&[a.used,a.limit,a.remaining].every(n=>Number.isInteger(n)&&n>=0)):null;
      const display=element('p');display.className='contractor-allowance';
      if(allowance){
        const start=date(allowance.periodStart),end=date(allowance.periodEnd);
        display.append(element('strong',allowance.remaining+' remaining'),document.createTextNode(' · '+allowance.used+' of '+allowance.limit+' used'));
        if(start&&end)display.append(element('br'),element('small',start+' to '+end+' (UTC)'));
      }else display.textContent=data?(active.has(tier)?'Allowance unavailable.':'No active allowance.'):'Sign in to see your verified allowance.';
      card.append(h,price,list,display);
      const extra=allowance?.standaloneEstimate;
      if(allowance?.remaining===0&&extra?.currency==='USD'&&
         Number.isSafeInteger(extra.cents)&&extra.cents>0&&
         /^[A-Z0-9]{13}$/.test(extra.hostedId)&&
         ['standard','semi-complex','detailed, itemized'].includes(extra.kind)){
        const purchase=element('form');
        purchase.className='contractor-standalone-estimate';
        purchase.method='post';
        purchase.action='https://www.paypal.com/ncp/payment/'+extra.hostedId;
        purchase.target='_blank';
        purchase.rel='noopener noreferrer';
        purchase.append(element('h4','One-time '+spec.label+' estimate'));
        purchase.append(element('p',whole(extra.cents)+' for one '+extra.kind+' estimate within your plan’s project limit. This is a separate service and does not add subscription credits.'));
        const buy=element('button','Buy Now');
        buy.type='submit';
        buy.setAttribute('aria-label','Buy one '+spec.label+' estimate for '+whole(extra.cents)+' (opens PayPal in a new tab)');
        purchase.append(buy);
        purchase.append(element('p','After payment, email your receipt number to superiorproconnect@outlook.com to arrange your estimate. Do not email customer contact details or confidential plans.'));
        card.append(purchase);
      }
      if(!data){
        const apply=element('a',open?'Create a Site B account':'Apply for license review');apply.href='#contractor-entry';card.append(apply);
      }
      if(active.has(tier)){
        const button=element('button','Open '+spec.label+' board');button.type='button';
        button.addEventListener('click',async()=>{try{await board(tier);status('Board loaded.');}catch(e){error(e);}});
        card.append(button);
      }
      target.append(card);
    }
  }
  function erase(){
    epoch+=1;
    key='';
    $('contractor-signin').reset();
    $('contractor-jobs').replaceChildren();
    $('contractor-dashboard').hidden=true;
    $('contractor-membership-actions').hidden=true;
    $('contractor-entry').hidden=false;
    renderPackages();
  }
  async function account(){
    const data=await api('/account');
    $('contractor-entry').hidden=true;
    $('contractor-dashboard').hidden=false;
    $('contractor-business').textContent=data.business;
    const tiers=Array.isArray(data.tiers)?data.tiers:[];
    const eligible=data.accountEligible??data.licenseCurrent;
    $('contractor-review').textContent=eligible?(tiers.length?'Choose an active board above.':open?'Choose a plan under Membership, Billing & Credits.':'License verified. No active Contractor memberships.'):open?'This account is restricted. Contact ProConnect for help.':'Application: '+data.state+(data.reviewNote?' · '+data.reviewNote:'');
    if($('contractor-reconsider'))$('contractor-reconsider').hidden=data.state!=='rejected';
    $('contractor-membership-actions').hidden=!eligible;
    renderPackages(data);
  }
  async function board(tier){
    const {jobs}=await api('/board/'+tier);
    const target=$('contractor-jobs');
    target.replaceChildren(element('h3',specs[tier].label+' board'));
    if(!jobs.length)target.append(element('p','No eligible open jobs on this board.'));
    for(const job of jobs){
      const card=element('article');card.className='contractor-job';
      card.append(element('h4',job.title),element('p',job.city+' · '+money(job.projectValueCents)+' project value'),element('p',job.scope));
      const offer=element('button','Prepare estimate');offer.type='button';card.append(offer);
      offer.addEventListener('click',()=>{
        const form=estimateForm(tier,job,card);offer.replaceWith(form);form.querySelector('textarea').focus();
      },{once:true});
      target.append(card);
    }
  }
  function decimal(value,digits,maxWhole){
    const raw=String(value??'').trim();
    if(!new RegExp('^\\d{1,'+maxWhole+'}(?:\\.\\d{1,'+digits+'})?$').test(raw))
      throw Error(digits===2?'Enter a dollar amount with up to two decimal places.':'Enter a quantity with up to three decimal places.');
    const [whole,fraction='']=raw.split('.');
    return Number(whole)*10**digits+Number(fraction.padEnd(digits,'0'));
  }
  const cents=value=>decimal(value,2,8);
  const qty=value=>decimal(value,3,7);
  function setInput(container,label,name,tag='input',options={}){
    const wrap=element('label',label+' '), input=element(tag);
    input.name=name;input.required=options.required??false;
    if(tag==='select')input.setAttribute('aria-label',label);
    if(options.maxLength)input.maxLength=options.maxLength;
    if(options.inputMode)input.inputMode=options.inputMode;
    if(options.placeholder)input.placeholder=options.placeholder;
    wrap.append(input);container.append(wrap);return input;
  }
  function downloadText(filename,lines){
    const url=URL.createObjectURL(new Blob([lines.join('\n')+'\n'],{type:'text/plain;charset=utf-8'}));
    const link=element('a');link.href=url;link.download=filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function estimateForm(tier,job,card){
    const form=element('form');
    const scope=setInput(form,'Scope','scope','textarea',{required:true,maxLength:2000});
    const materials=setInput(form,'Materials','materials','textarea',{required:true,maxLength:1500});
    const worksheet=element('fieldset');worksheet.className='worksheet';
    const intro=element('p',tier===C3?'Add optional worksheet rows to calculate and fill the itemized estimate.':'Calculate a private worksheet total. Individual worksheet rows are not shared with the customer.');
    intro.className='worksheet-help';
    const rows=element('div'), subtotal=element('p','No worksheet rows.');subtotal.className='contractor-total';subtotal.setAttribute('role','status');
    const add=element('button','Add worksheet row');add.type='button';
    worksheet.append(element('legend','Estimate worksheet'),intro,rows,add,subtotal);
    form.append(worksheet);
    const total=setInput(form,'Total in USD','total','input',{required:true,inputMode:'decimal'});
    const manual=tier===C3?setInput(form,'Line items, one per line (description | dollars)','items','textarea',{maxLength:4500}):null;
    const schedule=tier===C3?setInput(form,'Estimated schedule (optional)','schedule','textarea',{maxLength:1200}):null;
    const draft=element('button','Download draft estimate');draft.type='button';draft.className='secondary';
    form.append(draft,element('p','Downloading a draft does not save an estimate or use an allowance.'));
    setInput(form,'Type your signature','signedBy','input',{required:true,maxLength:100});
    const consent=setInput(form,'I approve this signature and estimate','consent','input',{required:true});
    consent.type='checkbox';consent.parentElement.className='contractor-consent';
    const rulesVersion=document.querySelector('meta[name="dot-operational-policy"]')?.content;
    if(rulesVersion){
      const policy=setInput(form,'I accept the current Rules & Regulations','rulesAccepted','input',{required:true});
      policy.type='checkbox';policy.parentElement.className='contractor-consent';
      const link=element('a','Read Rules & Regulations');link.href='/standards.html';link.target='_blank';link.rel='noopener noreferrer';form.append(link);
    }
    const submit=element('button','Submit signed estimate');form.append(submit);
    function readRows(){
      return [...rows.children].map(row=>({
        kind:row.querySelector('[name="kind"]').value,
        label:row.querySelector('[name="label"]').value.trim(),
        unit:row.querySelector('[name="unit"]').value.trim(),
        quantityMilli:qty(row.querySelector('[name="quantity"]').value),
        unitRateCents:cents(row.querySelector('[name="rate"]').value)
      }));
    }
    function calculate(){
      const entries=readRows();
      return entries.length?{entries,calc:calculateContractorWorksheet(tier,entries)}:null;
    }
    function update(){
      const has=rows.children.length>0;
      add.disabled=rows.children.length>=25;
      if(!has&&total.readOnly)total.value='';
      total.readOnly=has;
      if(manual){manual.disabled=has;manual.required=!has;manual.parentElement.hidden=has;}
      if(!has){subtotal.textContent='No worksheet rows.';return;}
      try{
        const {calc}=calculate();
        total.value=(calc.subtotalCents/100).toFixed(2);
        const amounts=Object.entries(calc.totalsByKind).filter(([,n])=>n>0).map(([kind,n])=>kind.charAt(0).toUpperCase()+kind.slice(1)+': '+money(n));
        subtotal.textContent='Worksheet total '+money(calc.subtotalCents)+(amounts.length?' · '+amounts.join(' · '):'');
      }catch{total.value='';subtotal.textContent='Complete all worksheet fields to calculate the total.';}
    }
    add.addEventListener('click',()=>{
      if(rows.children.length>=25)return;
      const row=element('div');row.className='worksheet-row';
      const kind=setInput(row,'Type','kind','select');
      for(const type of ['material','labor',...(tier===C1?[]:['equipment'])]){
        const option=element('option',type.charAt(0).toUpperCase()+type.slice(1));option.value=type;kind.append(option);
      }
      const label=setInput(row,'Description','label','input',{maxLength:100,required:true});
      setInput(row,'Unit','unit','input',{maxLength:24,required:true,placeholder:'hr, ea, sq ft'});
      setInput(row,'Quantity','quantity','input',{inputMode:'decimal',maxLength:11,required:true});
      setInput(row,'Rate per unit (USD)','rate','input',{inputMode:'decimal',maxLength:11,required:true});
      const remove=element('button','Remove');remove.type='button';remove.className='secondary';remove.setAttribute('aria-label','Remove worksheet row');
      remove.addEventListener('click',()=>{row.remove();update();add.focus();});
      row.append(remove);rows.append(row);update();label.focus();
    });
    rows.addEventListener('input',update);
    rows.addEventListener('change',update);
    update();
    function snapshot(){
      const worksheetData=calculate();
      const totalCents=worksheetData?.calc.subtotalCents??cents(total.value);
      return {worksheetData,totalCents};
    }
    draft.addEventListener('click',()=>{
      try{
        const {worksheetData,totalCents}=snapshot();
        const lines=['DRAFT ESTIMATE — NOT SUBMITTED',job.title,specs[tier].label,'Scope: '+scope.value,'Materials: '+materials.value];
        if(tier===C3&&worksheetData)for(const row of worksheetData.calc.rows)lines.push(row.label+' | '+money(row.amountCents));
        if(tier===C3&&!worksheetData&&manual?.value)lines.push(manual.value);
        if(schedule?.value)lines.push('Estimated schedule: '+schedule.value);
        lines.push('Total: '+money(totalCents));
        downloadText('superior-draft-estimate.txt',lines);
        status('Draft downloaded. Nothing was submitted.');
      }catch(e){error(e);}
    });
    form.addEventListener('submit',async event=>{
      event.preventDefault();submit.disabled=true;
      try{
        const data=Object.fromEntries(new FormData(form));
        const {worksheetData,totalCents}=snapshot();
        const lineItems=tier!==C3?[]:worksheetData?worksheetData.calc.rows.map(row=>({label:row.label,cents:row.amountCents})):data.items.trim().split('\n').map(line=>{
          const i=line.lastIndexOf('|');if(i<1)throw Error('Use description | dollars for each line.');
          return {label:line.slice(0,i).trim(),cents:cents(line.slice(i+1).trim())};
        });
        const payload={scope:data.scope,materials:data.materials,signedBy:data.signedBy,totalCents,signatureConsent:data.consent==='on',lineItems};
        if(rulesVersion){payload.rulesVersion=rulesVersion;payload.rulesAccepted=data.rulesAccepted==='on';}
        if(worksheetData)payload.worksheet=worksheetData.entries;
        if(tier===C3&&data.schedule?.trim())payload.schedule=data.schedule.trim();
        const accepted=await api('/board/'+tier+'/'+job.id+'/estimates',payload);
        form.remove();
        card.append(element('p','Signed estimate submitted.'));
        window.dotEstimateFeedback?.mount(card,{estimateId:accepted.estimateId,role:'contractor',getKey:()=>key});
        status('Your estimate is saved.');
        try{await account();}catch(e){if(e.name!=='AbortError')status('Estimate saved. Allowance could not be refreshed; reopen the workspace to check it.');}
      }catch(e){error(e);submit.disabled=false;}
    });
    return form;
  }
  renderPackages();
  $('contractor-apply').addEventListener('submit',async event=>{
    event.preventDefault();const form=event.currentTarget;
    if(!open&&form.elements.providerType?.value==='handyman'){
      status('Handyman providers apply through Construction Site A. Use the Handyman Services link above.');return;
    }
    const button=form.querySelector('button');button.disabled=true;
    try{
      const data=await api('/apply',Object.fromEntries(new FormData(form)));
      $('contractor-key-label').hidden=false;
      $('new-contractor-key').hidden=false;
      $('new-contractor-key').value=data.accessKey;
      form.reset();status(open?'Account created. Save your private key and use it to sign in below.':'Application saved for review. Save your private key.');
    }catch(e){error(e);}finally{button.disabled=false;}
  });
  $('contractor-signin').addEventListener('submit',async event=>{
    event.preventDefault();const form=event.currentTarget,button=form.querySelector('button');
    button.disabled=true;key=form.elements.key.value.trim();const entering=++epoch;
    try{await account();$('new-contractor-key').value='';$('new-contractor-key').hidden=true;$('contractor-key-label').hidden=true;status('Signed in.');}
    catch(e){if(entering===epoch){erase();error(e);}}
    finally{button.disabled=false;}
  });
  $('contractor-estimates').addEventListener('click',async()=>{
    try{
      const {estimates}=await api('/estimates');
      const target=$('contractor-jobs');
      target.replaceChildren(element('h3','My submitted estimates'));
      if(!estimates.length)target.append(element('p','No estimates submitted.'));
      for(const item of estimates){
        const card=element('article');card.className='contractor-job';
        card.append(element('p',item.title+' · '+money(item.totalCents)+(item.selected?' · Selected':'')));
        const download=element('button','Download saved estimate');download.type='button';download.className='secondary';
        download.onclick=async()=>{
          download.disabled=true;
          try{
            const {estimate}=await api('/estimates/'+item.id);
            const lines=['SUBMITTED ESTIMATE',estimate.title,estimate.business,'Scope: '+estimate.scope,'Materials: '+estimate.materials];
            for(const row of estimate.lineItems||[])lines.push(row.label+' | '+money(row.cents));
            if(estimate.schedule)lines.push('Estimated schedule: '+estimate.schedule);
            lines.push('Total: '+money(estimate.totalCents),'Signed by: '+estimate.signedBy);
            downloadText('superior-saved-estimate.txt',lines);
          }catch(e){error(e);}finally{download.disabled=false;}
        };
        card.append(download);
        if(item.selected){
          const reveal=element('button','Show customer contact');reveal.type='button';
          reveal.onclick=async()=>{
            try{
              const {contact}=await api('/contact/'+item.jobId);
              reveal.replaceWith(element('p',[contact.name,contact.email,contact.phone,contact.address].filter(Boolean).join(' · ')));
            }catch(e){error(e);}
          };
          card.append(reveal);
        }
        target.append(card);
        window.dotEstimateFeedback?.mount(card,{estimateId:item.id,role:'contractor',getKey:()=>key});
      }
    }catch(e){error(e);}
  });
  $('contractor-logout').addEventListener('click',()=>{erase();status('Signed out.');});
  $('contractor-reconsider')?.addEventListener('submit',async event=>{
    event.preventDefault();const form=event.currentTarget;
    try{await api('/reconsider',Object.fromEntries(new FormData(form)));form.reset();await account();status('Reconsideration requested.');}
    catch(e){error(e);}
  });
})();

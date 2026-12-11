import { perProjectFeesFromDollars } from './dot-per-project-fees.mjs';
const id=name=>document.getElementById(name);
const usd=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n/100);
const path='/api/owner/bids/per-project';
const stateLabels={requested:'Requested','in-progress':'In progress',awarded:'Awarded','not-awarded':'Not awarded',withdrawn:'Withdrawn'};
function el(parent,tag,text) {
  const part=document.createElement(tag);
  if(text!==undefined)part.textContent=text;
  parent.append(part);return part;
}
const show=message=>{id('owner-status').textContent=message;};
async function api(suffix='',body) {
  const resp=await fetch(path+suffix,body===undefined?{}:{method:'POST',headers:{'content-type':'application/json','x-spc2-session':'1'},body:JSON.stringify(body)});
  let result;
  try{result=await resp.json();}catch{throw new Error('Owner review is unavailable.');}
  if(!resp.ok)throw new Error(result.error||'Could not load the request.');
  return result;
}
function field(parent,label,tag,name) {
  const wrap=el(parent,'label',label), input=el(wrap,tag);
  input.name=name;return input;
}
function addDecision(parent,project,row) {
  const actions=project.status==='requested'?['in-progress']:project.status==='in-progress'?['awarded','not-awarded']:[];
  if(!actions.length)return;
  const form=el(parent,'form');
  const status=field(form,'Verified decision','select','status');
  el(status,'option','Select a decision').value='';
  for(const name of actions)el(status,'option',stateLabels[name]).value=name;
  status.required=true;
  const value=field(form,'Verified awarded value (USD)','input','awardedValue');
  value.inputMode='decimal';value.maxLength=18;value.parentElement.hidden=true;
  status.addEventListener('change',()=>{const award=status.value==='awarded';value.parentElement.hidden=!award;value.required=award;if(!award)value.value='';});
  const reference=field(form,'Decision or award verification reference','textarea','reference');
  reference.required=true; reference.maxLength=500; reference.minLength=5;
  const confirm=field(form,'I checked the records and confirm this decision.','input','verified');
  confirm.type='checkbox';confirm.required=true;confirm.className='project-confirm';
  const button=el(form,'button','Save verified decision');button.type='submit';button.className='bid-button';
  form.addEventListener('submit',async e=>{
    e.preventDefault();button.disabled=true;
    try {
      const next={status:status.value,verified:confirm.checked,verificationReference:reference.value};
      if(status.value==='awarded')next.awardedValueCents=perProjectFeesFromDollars(value.value).projectValueCents;
      const {project:result}=await api('/'+encodeURIComponent(project.id),next);
      show('Decision saved. No payment action was taken.');
      renderDetail(row,result);
    } catch(err){show(err.message);button.disabled=false;}
  });
}
function renderDetail(row,project) {
  row.replaceChildren();
  el(row,'h3',project.title);
  el(row,'p',stateLabels[project.status]||'Unknown state');
  el(row,'p',project.location+(project.bidDueDate?' · Bid due '+project.bidDueDate:''));
  el(row,'p',project.scope);
  el(row,'p','Estimate based on '+usd(project.fees.projectValueCents));
  if(project.awardedValueCents!=null)el(row,'p','Verified award: '+usd(project.awardedValueCents));
  for(const fee of project.feeRecords||[]) {
    const description={conditional:'conditional estimate',calculated:'calculated, not a payment record','not-applicable':'not applicable'}[fee.state]||fee.state;
    el(row,'p',(fee.kind==='upfront'?'Upfront':'Success fee')+': '+usd(fee.amountCents)+' · '+description+'.');
  }
  for(const event of project.activity||[])el(row,'p',new Date(event.occurredAt).toLocaleString()+' · '+stateLabels[event.status]+(event.verificationReference?' · '+event.verificationReference:''));
  addDecision(row,project,row);
}
async function refresh() {
  const list=id('owner-projects');list.replaceChildren();
  show('Loading private requests…');
  try {
    const {projects}=await api();
    for(const project of projects) {
      const row=el(list,'li');el(row,'h3',project.title);el(row,'p',project.location+' · '+(stateLabels[project.status]||'Unknown state'));
      const button=el(row,'button','Review request');button.type='button';button.className='bid-outline';
      button.addEventListener('click',async()=>{button.disabled=true;try{
        const {project:detail}=await api('/'+encodeURIComponent(project.id));renderDetail(row,detail);show('Project loaded.');
      }catch(err){show(err.message);button.disabled=false;}});
    }
    show(projects.length?'Showing '+projects.length+' request'+(projects.length===1?'':'s')+'.':'No saved requests.');
  }catch(err){show(err.message);}
}
id('refresh-queue').addEventListener('click',refresh);
refresh();

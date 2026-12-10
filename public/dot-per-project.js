import { perProjectFees,perProjectFeesFromDollars } from './dot-per-project-fees.mjs';
const $=id=>document.getElementById(id);
const path='/api/bids/per-project';
const money=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const usd=cents=>money.format(cents/100);
let key='', pending=null;
try { key=sessionStorage.getItem('spc-customer')||''; } catch {}
const feesFromInput=()=>perProjectFeesFromDollars($('project-value').value);
const describe=fees=>usd(fees.upfrontCents)+' upfront, plus '+usd(fees.contingentFeeEstimateCents)+' if awarded at the entered value.';
$('calculator').addEventListener('submit',e=>{
  e.preventDefault();
  try {$('fee-result').textContent=describe(feesFromInput());}
  catch (err) {$('fee-result').textContent=err.message;}
});
$('project-value').addEventListener('input',()=>{$('fee-result').textContent='';});
async function api(suffix='',options={}) {
  const response=await fetch(path+suffix,{...options,headers:{'x-customer-account':key,...options.headers}});
  let payload;
  try {payload=await response.json();} catch {throw new Error('Project records are temporarily unavailable.');}
  if(!response.ok)throw new Error(payload.error||'Project request failed.');
  return payload;
}
function addText(parent,tag,text) {const child=document.createElement(tag); child.textContent=text;parent.append(child);return child;}
async function showProjects() {
  const {projects}=await api();
  if (!Array.isArray(projects)) throw new Error('Project records are temporarily unavailable.');
  const list=$('project-list'); list.replaceChildren();
  for(const project of projects) {
    const row=document.createElement('li'); list.append(row);
    addText(row,'h3',project.title);
    addText(row,'p',project.location+(project.bidDueDate?' · Bid due '+project.bidDueDate:''));
    addText(row,'p',project.scope);
    const statusLabels={requested:'Request saved',withdrawn:'Withdrawn','in-progress':'In progress',awarded:'Award confirmed','not-awarded':'No award recorded'};
    addText(row,'p',statusLabels[project.status]||'Status unavailable');
    if(project.status==='awarded' && Number.isSafeInteger(project.awardedValueCents)){
      const contingent=perProjectFees(project.awardedValueCents).contingentFeeEstimateCents;
      addText(row,'p','Awarded at '+usd(project.awardedValueCents)+'. Upfront calculation: '+usd(project.fees.upfrontCents)+'. Final success fee calculation: '+usd(contingent)+'.');
    } else if(project.status==='not-awarded')addText(row,'p','No success fee applies.');
    else if(project.status!=='withdrawn')addText(row,'p',describe(project.fees));
    if(project.status==='requested') {
      const button=addText(row,'button','Withdraw request');button.type='button';button.className='bid-outline';
      button.addEventListener('click',async()=>{
        if (!window.confirm('Withdraw this project request?')) return;
        button.disabled=true;
        try {await api('/'+encodeURIComponent(project.id)+'/withdraw',{method:'POST'});await showProjects();$('project-status').textContent='Request withdrawn.';}
        catch (err) {$('project-status').textContent=err.message;button.disabled=false;}
      });
    }
  }
  if(!projects.length)addText(list,'li','No project requests yet.');
}
$('load-projects').addEventListener('click',async e=>{
  const button=e.currentTarget, typed=$('access-key').value.trim();
  $('request-project').hidden=true; $('project-list').replaceChildren();
  if (typed) {if(typed!==key)pending=null;key=typed;}
  if(!/^[a-f0-9]{64}$/.test(key)){$('project-status').textContent='Enter your private customer access key.';return;}
  button.disabled=true;
  try {
    await showProjects();
    $('access-key').value=''; $('project-status').textContent='Private project list loaded.';$('request-project').hidden=false;
  } catch(err){$('project-status').textContent=err.message;}
  finally{button.disabled=false;}
});
$('request-project').addEventListener('submit',async e=>{
  e.preventDefault();
  const form=e.currentTarget, button=form.querySelector('button[type="submit"]');
  try {
    const fees=feesFromInput();
    const {title,location,scope,bidDueDate}=Object.fromEntries(new FormData(form));
    const body={title,location,scope,bidDueDate,projectValueCents:fees.projectValueCents};
    const fingerprint=JSON.stringify(body);
    if(pending?.fingerprint!==fingerprint) pending={fingerprint,id:crypto.randomUUID()};
    button.disabled=true;
    await api('',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...body,submissionId:pending.id})});
    form.reset();pending=null;
    try {await showProjects();$('project-status').textContent='Project request saved. No charge was made.';}
    catch {$('project-status').textContent='Project request saved. Use “View my requests” to refresh the list.';}
  } catch(err){$('project-status').textContent=err.message;}
  finally{button.disabled=false;}
});

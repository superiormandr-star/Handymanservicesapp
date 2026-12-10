// Load only for /#customers when server-side DOT_CUSTOMER_WORKFLOWS is enabled.
(() => {
 const form=document.querySelector('#customer-job-form');
 if(!form||form.querySelector('#dot-customer-eligibility'))return;
 const block=document.createElement('fieldset');
 block.id='dot-customer-eligibility';
 block.innerHTML=`<legend>Job eligibility</legend>
 <p>Basic jobs with up to $200 in labor can be posted with a free customer account when you provide any needed materials. Other jobs require a verified customer membership covering both Construction and Automotive. If you are unsure, your job will not be published yet.</p>
 <label>Estimated labor cost in dollars (not including materials)<input type="text" inputmode="decimal" maxlength="13" id="dot-customer-labor" pattern="(?:0|[1-9][0-9]{0,9})(?:[.][0-9]{1,2})?" placeholder="For example, 200.00"></label>
 <input type="hidden" name="laborCents">
 <label>How would you describe the work?<select name="jobComplexity"><option value="">Choose one</option><option value="basic">Basic or minimal work</option><option value="non-basic">More involved than basic work</option><option value="unknown">Not sure yet</option></select></label>
 <label>Who supplies needed materials?<select name="materialsSource"><option value="">Choose one</option><option value="customer">I will provide them</option><option value="professional">The professional will provide them</option><option value="none">No materials are needed</option><option value="unknown">Not sure yet</option></select></label>`;
 form.prepend(block);
 const heading=document.querySelector('.customer-page-heading p:last-child');
 if(heading)heading.textContent='One customer account covers Construction and Automotive. You choose how many estimates to receive. Your contact information stays private until you select a professional.';
 const note=form.querySelector('.customer-note');
 if(note)note.textContent='Enter either a phone number or email. Job eligibility is checked before posting. Choose one, two or three estimates.';
 const amount=block.querySelector('#dot-customer-labor'),cents=form.elements.laborCents;
 function sync(){
  const match=/^(0|[1-9][0-9]{0,9})(?:[.]([0-9]{1,2}))?$/.exec(amount.value.trim());
  cents.value=match?String(Number(match[1])*100+Number((match[2]||'').padEnd(2,'0'))):'';
 }
 amount.addEventListener('input',sync);
 form.addEventListener('submit',sync,true);
 form.addEventListener('reset',()=>queueMicrotask(sync));
 for(const button of form.querySelectorAll('button[type="submit"]')){
  if(button.textContent.trim()==='Post job for free')button.textContent='Submit job for eligibility check';
 }
})();

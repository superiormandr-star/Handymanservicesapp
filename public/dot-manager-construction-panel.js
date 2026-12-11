(() => {
 const panel=document.getElementById('dot-manager-construction-tools');
 const target=document.getElementById('dot-manager-estimate-form'),status=document.getElementById('dot-manager-estimate-status');
 if(!panel||!target||!status)return;
 const node=(tag,text)=>{const el=document.createElement(tag);if(text)el.textContent=text;return el;};
 const endpoint='/api/manager/construction-calculator';
 async function call(body){
  const r=await fetch(endpoint,{credentials:'same-origin',cache:'no-store',...(body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})});
  const data=await r.json();if(!r.ok)throw Error(data.error||'The calculator is unavailable.');return data;
 }
 function field(parent,name,label,options){
  const wrap=node('label',label+' '),el=node(options?'select':'input');el.name=name;
  if(options)for(const [value,caption] of options){const o=node('option',caption);o.value=value;el.append(o);}
  else{el.inputMode='decimal';el.maxLength=9;}
  wrap.append(el);parent.append(wrap);return el;
 }
 const workspace=document.getElementById('workspace');
 async function visibility(){
  if(workspace?.hidden){panel.hidden=true;panel.open=false;target.replaceChildren();return;}
  try{await call();if(!workspace?.hidden)panel.hidden=false;}catch{panel.hidden=true;}
 }
 if(workspace)new MutationObserver(visibility).observe(workspace,{attributes:true,attributeFilter:['hidden']});
 visibility();
 let busy=false;
 panel.addEventListener('toggle',async()=>{
  if(!panel.open||target.childElementCount||busy)return;
  busy=true;status.textContent='Loading estimator…';
  try{
   const {items}=await call(),form=node('form');
   const scope=field(form,'kind','Work type',[['concrete','Concrete slab'],['asphalt','Asphalt paving'],['home-remodel','Home remodel'],['commercial-building','Commercial building work']]);
   field(form,'materialsSource','Who supplies materials?', [['professional','Professional'],['customer','Customer'],['none','No materials']]);
   const inputs=node('div');form.append(inputs);
   const render=()=>{
    inputs.replaceChildren();
    const kind=scope.value;
    if(kind==='concrete'||kind==='asphalt'){
     inputs.append(node('p',kind==='concrete'?'Simple rectangular slabs only.':'Simple rectangular paving areas only.'));
     const prefix=kind==='concrete'?'slab':'asphalt';
     field(inputs,prefix+'Length','Length (feet)').required=true;field(inputs,prefix+'Width','Width (feet)').required=true;
     field(inputs,kind==='concrete'?'slabThickness':'asphaltDepth','Thickness (inches)').required=true;
     field(inputs,kind==='concrete'?'slabDemo':'asphaltRemoval','Remove existing surface?', [['no','No'],['yes','Yes']]);
    }else{
     inputs.append(node('p','Enter the complete nonstructural scope. Structural or unlisted work needs a separate estimate.'));
     const choices=[['','Choose work item'],...Object.entries(items[kind]||{}).map(([k,v])=>[k,v.label+' ('+v.unit+')'])];
     for(let i=1;i<=4;i++){field(inputs,'itemizedCode'+i,'Work item '+i,choices);field(inputs,'itemizedQuantity'+i,'Quantity '+i);}
    }
    status.textContent='';
   };
   scope.addEventListener('change',render);render();
   const calc=node('button','Calculate estimate');calc.type='submit';form.append(calc);target.append(form);
   form.addEventListener('submit',async e=>{
    e.preventDefault();calc.disabled=true;status.textContent='Calculating…';
    try{
     const r=await call(Object.fromEntries(new FormData(form)));
     const q=r.quantities||{};const facts=[q.squareFeet&&q.squareFeet+' sq ft',q.cubicYards&&q.cubicYards+' cubic yards',q.shortTons&&q.shortTons+' short tons',q.lineCount&&q.lineCount+' work items'].filter(Boolean);
     const money=c=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(c/100);
     const note=r.state==='estimated'?'Estimated range: '+money(r.lowerCents)+'–'+money(r.upperCents)+'. Not a final quote.':
      r.reason==='approved-rates-missing'?'No price yet. An approved rate or asphalt density is missing.':'Check the scope, quantities and material source. No price was guessed.';
     status.textContent=(facts.length?facts.join(' · ')+'. ':'')+note;
    }catch(err){status.textContent=err.message;}finally{calc.disabled=false;}
   });
  }catch(err){status.textContent=err.message;}finally{busy=false;}
 });
})();

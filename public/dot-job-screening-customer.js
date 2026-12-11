(() => {
 const form=document.querySelector('#customer-job-form'),dash=document.querySelector('#customer-job-dashboard');
 if(!form||!dash)return;
 const wrap=document.createElement('label');
 wrap.append('Measurements, quantities, or details that help us estimate the job ');
 const input=document.createElement('textarea');input.name='measurements';input.maxLength=800;
 input.placeholder='Example: two loose boards, each 6 feet long';wrap.append(input);
 const notice=document.createElement('p');
 notice.textContent='Jobs stay private until screened. The Manager may review supporting photos and ask for details. Avoid uploading faces, license plates, documents with personal information, or exact addresses in attachments.';
 const permission=document.createElement('label');
 const check=document.createElement('input');check.type='checkbox';check.name='screeningPhotoConsent';
 permission.append(check,' I allow the private Manager to assess any job photos I upload.');
 form.querySelector('button[type="submit"]').before(wrap,notice,permission);
 if(document.currentScript?.dataset.routineSiteB==='1'||document.currentScript?.dataset.jobRateRules==='1'){
   const publish=document.createElement('label'), opt=document.createElement('input');
   opt.type='checkbox';opt.name='routineBoardConsent';
   publish.append(opt,' If my construction job clearly fits Site B, show a short anonymous summary on the matching members-only board after screening. My contacts, exact address and files stay private.');
   form.querySelector('button[type="submit"]').before(publish);
 }
 if(document.currentScript?.dataset.jobRateRules==='1'){
   const details=document.createElement('details'), heading=document.createElement('summary');
   heading.textContent='Construction quantity calculator';details.append(heading);
   function select(parent,name,title,entries){
     const l=document.createElement('label'), field=document.createElement('select');field.name=name;
     for(const [value,caption] of entries){const o=document.createElement('option');o.value=value;o.textContent=caption;field.append(o);}
     l.append(title+' ',field);parent.append(l);return field;
   }
   function input(parent,name,title,type='text'){
     const l=document.createElement('label'), field=document.createElement('input');field.name=name;field.type=type;
     if(type==='text'){field.inputMode='decimal';field.maxLength=9; l.append(title+' ',field);}
     else l.append(field,' '+title);
     parent.append(l);return field;
   }
   const kind=select(details,'','Work type',[['','Choose if applicable'],['concrete','Rectangular concrete slab'],['asphalt','Asphalt paving'],['home-remodel','Home remodel'],['commercial-building','Commercial building work']]);
   const concrete=document.createElement('fieldset'),asphalt=document.createElement('fieldset'),items=document.createElement('fieldset');
   details.append(concrete,asphalt,items);
   input(concrete,'concreteSimpleSlab','This is a simple rectangular slab, not an engineered foundation.','checkbox');
   input(asphalt,'asphaltSimple','This is a simple rectangular paving area, not work that needs an engineered design.','checkbox');
   for(const [parent,fields] of [[concrete,[['slabLength','Length (feet)'],['slabWidth','Width (feet)'],['slabThickness','Thickness (inches)']]],
     [asphalt,[['asphaltLength','Length (feet)'],['asphaltWidth','Width (feet)'],['asphaltDepth','Compacted depth (inches)']]]]){
     for(const [name,title] of fields)input(parent,name,title);
   }
   const yn=[['','Choose'],['no','No'],['yes','Yes']];
   select(concrete,'slabDemo','Remove the existing slab?',yn);select(asphalt,'asphaltRemoval','Remove the existing pavement?',yn);
   const work=document.createElement('input');work.type='hidden';work.name='itemizedKind';items.append(work);
   input(items,'itemizedCompleteScope','These items describe the full scope. No structural, electrical, mechanical, or other unlisted work is needed.','checkbox');
   const common=[['flooring-install','Install flooring (sq ft)'],['interior-paint','Paint interior surfaces (sq ft)']];
   const types={
    'home-remodel':[...common,['drywall-patch','Patch drywall (sq ft)'],['baseboard-install','Install baseboards (linear ft)'],['cabinet-install','Install cabinets (each)'],['tile-install','Install tile (sq ft)']],
    'commercial-building':[...common,['drywall-finish','Finish drywall (sq ft)'],['baseboard-install','Install wall base (linear ft)'],['ceiling-tile-replace','Replace ceiling tiles (sq ft)'],['door-hardware-replace','Replace door hardware (each)']]
   };
   select(items,'itemizedEstimateFormat','Estimate detail',[['','Choose if you know'],['standard','Standard scope and total'],['semi-complex','Separate scope, material and labor breakdown'],['detailed-itemized','Detailed line-by-line estimate']]);
   const rows=document.createElement('div');items.append(rows);
   function sync(){
    for(const [scope,group] of [['concrete',concrete],['asphalt',asphalt],['items',items]]){
     const show=scope==='items'?Object.hasOwn(types,kind.value):kind.value===scope;
     group.hidden=!show;group.disabled=!show;
    }
    if(Object.hasOwn(types,kind.value)&&work.value!==kind.value){
     work.value=kind.value;rows.replaceChildren();
     for(let i=1;i<=4;i++){select(rows,'itemizedCode'+i,'Work item '+i,[['','Choose an item'],...types[kind.value]]);input(rows,'itemizedQuantity'+i,'Quantity '+i);}
    }
   }
   kind.addEventListener('change',sync);form.addEventListener('reset',()=>setTimeout(sync,0));sync();
   form.querySelector('button[type="submit"]').before(details);
 }
 const panel=document.createElement('section');
 panel.setAttribute('aria-live','polite');
 document.querySelector('#customer-job-summary').after(panel);
 const labels={pending:'Waiting for screening',screening_failed:'Screening needs another look',reviewed:'Screened; waiting for owner review',needs_info:'More information is needed',membership_required:'Verified customer membership required',published:'Screening approved',rejected:'Not approved for publication'};
 function add(tag,value,parent=panel){const el=document.createElement(tag);el.textContent=value;parent.append(el);return el;}
 const key=()=>{try{return sessionStorage.getItem('spc-customer')||'';}catch{return '';}};
 async function read(){
   panel.replaceChildren();
   const h=location.hash.match(/^#my-job\/([a-f0-9-]{36})\/[a-f0-9]{64}$/);
   const account=key();
   if(!h||!account)return;
   const endpoint='/api/job-screening/'+h[1];
   try{
    const r=await fetch(endpoint,{headers:{'x-customer-account':account}});
    if(!r.ok||location.hash!==h[0])return;
    const {job}=await r.json();
    if(location.hash!==h[0])return;
    add('h4','Screening: '+(labels[job.state]||'In review'));
    if(job.ownerQuestion)add('p',job.ownerQuestion);
    if(job.quantity?.kind==='concrete'&&Number.isFinite(job.quantity.cubicYards))
      add('p','Calculated slab: '+job.quantity.squareFeet+' sq ft, '+job.quantity.cubicYards+' yd³ of concrete. This is not a quote.');
    if(job.quantity?.kind==='asphalt'&&Number.isFinite(job.quantity.squareFeet))
      add('p','Measured paving area: '+job.quantity.squareFeet+' sq ft'+(Number.isFinite(job.quantity.tons)?', '+job.quantity.tons+' tons of asphalt.':'.'));
    if(Number.isInteger(job.quantity?.lineCount))add('p','Recorded '+job.quantity.lineCount+' work items. This is not a quote.');
    if(job.state==='membership_required'){
      add('p','Your job is saved and stays private until approved. One $9.99/month customer membership covers Construction and Automotive. You can return to this job under My jobs without posting it again.');
      const membership=add('a','Review $9.99/month customer membership');
      membership.href='/membership-credits?role=customer#available-memberships';
      membership.rel='noreferrer';
    }
    if(['needs_info','screening_failed'].includes(job.state)){
      for(const question of job.questions||[])add('p',question);
      const edit=add('form','');
      const label=add('label','Your clarification',edit);
      const answer=document.createElement('textarea');answer.required=true;answer.minLength=8;answer.maxLength=1400;label.append(answer);
      const laborLabel=add('label','Corrected labor cost in USD, if needed',edit);
      const labor=document.createElement('input');labor.inputMode='decimal';labor.maxLength=13;laborLabel.append(labor);
      const select=(title,entries)=>{
       const label=add('label',title,edit),s=document.createElement('select');label.append(s);
       for(const [key,caption] of entries){const o=document.createElement('option');o.value=key;o.textContent=caption;s.append(o);}return s;
      };
      const complexity=select('Corrected scope, if needed',[['','No change'],['basic','Basic'],['complex','More involved']]);
      const materials=select('Corrected materials source, if needed',[['','No change'],['customer','Customer supplies'],['professional','Professional supplies'],['none','No materials']]);
      const dimensionLabel=add('label','Additional measurements, if needed',edit);
      const dimensions=document.createElement('textarea');dimensions.maxLength=800;dimensionLabel.append(dimensions);
      const button=add('button','Send clarification',edit),message=add('p','',edit);
      edit.addEventListener('submit',async e=>{
        e.preventDefault();button.disabled=true;
        try{
         const body={version:job.version,clarification:answer.value};
         if(labor.value.trim()){
          const units=labor.value.trim().match(/^(\d{1,9})(?:[.](\d{1,2}))?$/);
          if(!units)throw Error('Enter a numeric labor amount, for example 120.50.');
          body.laborCents=Number(units[1])*100+Number((units[2]||'').padEnd(2,'0'));
         }
         if(complexity.value)body.complexity=complexity.value;
         if(materials.value)body.materialsSource=materials.value;
         if(dimensions.value.trim())body.measurements=dimensions.value.trim();
         const sent=await fetch(endpoint,{method:'POST',headers:{'x-customer-account':account,'content-type':'application/json'},body:JSON.stringify(body)});
         if(!sent.ok)throw Error((await sent.json()).error);
         await read();
        }catch(err){message.textContent=err.message;button.disabled=false;}
      });
    }
   }catch{}
 }
 window.addEventListener('hashchange',read);
 document.querySelector('#customer-job-refresh')?.addEventListener('click',read);
 read();
})();

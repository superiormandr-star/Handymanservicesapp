(() => {
  'use strict';
  const root='/api/proconnect-admin';
  const by=id=>document.getElementById(id);
  const labels={
    construction:'Construction',automotive:'Automotive',bids:'Contractor Bids',siteA:'Construction Site A',siteB:'Construction Site B',
    members:'Members',billing:'Billing',credits:'Credits',jobScreening:'Job screening',jobs:'Jobs',estimates:'Estimates',
    ratings:'Ratings',perProject:'Per Project',businessManagement:'Business Management',
    reviewed:'Reviewed',membership_required:'Membership required',screening_failed:'Screening needs a retry',pending:'Pending review',pending_review:'Pending review',submitted:'Submitted',assessed:'Assessed',ready:'Ready for review',
    awaiting_review:'Awaiting review',screening:'Screening',needs_info:'Needs information',info_requested:'Information requested',
    published:'Published',rejected:'Rejected',open:'Open',closed:'Closed',active:'Active',archived:'Archived',
    assessment_unavailable:'Assessment unavailable',missing_information:'Missing information',photos_unavailable:'Photos unavailable',
    possible_split:'Possible overlapping scope',possible_undervaluation:'Possible understated price',conflicting_scope:'Conflicting scope',
    basic:'Basic',complex:'Complex',customer:'Customer',professional:'Service provider',none:'No materials needed',
    free:'Free access',paid:'Shared customer subscription required',hold:'Hold for clarification',
    'source-only':'Catalog evidence only',approved:'Approved catalog evidence'
  };
  const text=(tag,value='',className='')=>{
    const n=document.createElement(tag);
    n.textContent=typeof value==='string'||typeof value==='number'?String(value):'';
    if(className)n.className=className;
    return n;
  };
  const label=value=>Object.hasOwn(labels,value)?labels[value]:String(value??'Unknown').replace(/[_-]/g,' ').replace(/([a-z])([A-Z])/g,'$1 $2').replace(/^./,c=>c.toUpperCase());
  const str=(v,otherwise='Not recorded')=>typeof v==='string'&&v.trim()?v:otherwise;
  const list=v=>Array.isArray(v)?v:[];
  const isRecord=v=>v&&typeof v==='object'&&!Array.isArray(v);
  const date=(v,short=false)=>{
    const d=new Date(v);
    return v!=null&&!Number.isNaN(d.valueOf())?d.toLocaleString(undefined,{dateStyle:'medium',...(short?{}:{timeStyle:'short'})}):'Not recorded';
  };
  const money=(cents,currency='USD')=>{
    if(!Number.isSafeInteger(cents))return 'Not verified';
    try{return new Intl.NumberFormat(undefined,{style:'currency',currency}).format(cents/100);}
    catch{return 'Currency unavailable';}
  };
  const number=v=>Number.isFinite(v)?v.toLocaleString():'Not verified';
  const scalar=v=>typeof v==='boolean'?(v?'Yes':'No'):typeof v==='number'?number(v):str(v,'Not verified');
  const cell=(dl,name,value)=>{
    const el=text('div');
    el.append(text('dt',name),text('dd',value));
    dl.append(el);
  };
  let jobs=[], selectedId=null, selection=0, workspaceGeneration=0, actionBusy=false, locked=false;
  const drafts=new Map();
  let activeList=0;
  const pageStatus=msg=>{by('page-status').textContent=msg;};
  const jobStatus=msg=>{by('job-status').textContent=msg;};

  function lock(message='Owner access required. Sign in, then return here.'){
    locked=true;++workspaceGeneration;++selection;++activeList; jobs=[]; selectedId=null; drafts.clear();
    for(const id of ['metrics','issues','packages','sources','jobs','job-detail']) by(id).replaceChildren();
    by('workspace').hidden=true;
    by('jump-jobs').hidden=true;
    by('owner-sign-in').hidden=false;
    by('reload-all').hidden=false;
    pageStatus(message);jobStatus('Choose a customer job to begin.');
  }
  async function api(path,{method='GET',body,base=root}={}){
    const generation=workspaceGeneration;
    const headers=method==='POST'?{'content-type':'application/json','x-spc2-session':'1'}:{};
    let response;
    try{response=await fetch(base+path,{method,headers,body:body&&JSON.stringify(body),credentials:'same-origin',cache:'no-store'});}
    catch{throw new Error('Cannot reach the owner service. Check your connection and try again.');}
    if(generation!==workspaceGeneration){ const err=new Error('Workspace changed.');err.stale=true;throw err; }
    if(response.status===401){lock();const err=new Error('Owner access required.');err.status=401;throw err;}
    let payload;
    try{payload=await response.json();}catch{payload={};}
    if(!response.ok){
      const fallback=response.status===409?'This job changed. Review the latest version before retrying.':'The owner service could not complete this request.';
      const error=new Error(str(payload?.error,fallback));error.status=response.status;throw error;
    }
    return isRecord(payload)?payload:{};
  }
  function metricLabel(key){
    if(/cents$/i.test(key))return label(key.replace(/cents$/i,''));
    return label(key);
  }
  function renderOverview(payload){
    const data=isRecord(payload.report)?payload.report:payload;
    const metrics=by('metrics'), issues=by('issues'), packages=by('packages'), sources=by('sources');
    metrics.replaceChildren();issues.replaceChildren();packages.replaceChildren();sources.replaceChildren();
    const coverage=data.packageCoverage;
    if(isRecord(coverage)){
      cell(metrics,'Identified package slots',number(coverage.identifiedSlots)+' of '+number(coverage.expectedSlots));
      cell(metrics,'Slots not yet verified',number(coverage.unverifiedSlots));
      if(Number.isFinite(coverage.sourceOnlySlots))cell(metrics,'Slots with catalog evidence only',number(coverage.sourceOnlySlots));
    }
    if(isRecord(data.metrics)){
      for(const [key,value] of Object.entries(data.metrics).slice(0,16)){
        if(isRecord(value)||Array.isArray(value))continue;
        cell(metrics,metricLabel(key),/cents$/i.test(key)?money(value):scalar(value));
      }
    }
    const rows=list(coverage?.slots).length?list(coverage.slots):list(data.packages);
    if(rows.length){
      for(const row of rows.slice(0,60)){
        if(!isRecord(row))continue;
        const article=text('article','','package');
        const title=label(row.label??row.name??row.key??row.id??'Package');
        article.append(text('h3',title));
        if(row.division)article.append(text('p',label(row.division)));
        if(row.catalogEvidence)article.append(text('p',label(row.catalogEvidence)));
        if(row.status)article.append(text('p',label(row.status)));
        if(row.policy?.exclusiveBoard===true){
          article.append(text('p','Independent board · '+number(row.policy.estimatesPerCycle)+' estimates per cycle'));
          article.append(text('p','Project ceiling: '+money(row.policy.maxProjectCents)));
        }
        if(Object.hasOwn(row,'activeCount'))article.append(text('p','Active records: '+number(row.activeCount)));
        if(Object.hasOwn(row,'observedCount'))article.append(text('p','Observed records: '+number(row.observedCount)));
        packages.append(article);
      }
    }else packages.append(text('p','Package records are not available in this response.'));
    for(const issue of list(data.issues).slice(0,30)){
      const row=text('article','','issue');
      if(typeof issue==='string')row.append(text('p',issue));
      else if(isRecord(issue)){
        row.append(text('h3',str(issue.title,issue.severity==='attention'?'Needs attention':'Note')));
        if(issue.detail||issue.message)row.append(text('p',str(issue.detail??issue.message)));
        if(Number.isFinite(issue.count))row.append(text('p','Records: '+number(issue.count)));
      }
      if(row.childElementCount)issues.append(row);
    }
    if(isRecord(data.sources)){
      const unavailable=Object.entries(data.sources).filter(([,source])=>source?.available!==true).map(([key])=>label(key));
      if(unavailable.length)issues.append(text('p','Sources not verified: '+unavailable.join(', '),'issue'));
      for(const [name,source] of Object.entries(data.sources).slice(0,24)){
        const card=text('article','','package');
        card.append(text('h3',label(name)));
        if(source?.available!==true)card.append(text('p','Not verified'));
        else if(isRecord(source.data)){
          const facts=text('dl','','facts');
          const counts=Object.entries(source.data).flatMap(([key,value])=>isRecord(value)?
            Object.entries(value).map(([inner,count])=>[label(key)+' · '+label(inner),count]):[[label(key),value]]);
          for(const [caption,count] of counts.filter(([,count])=>Number.isFinite(count)).slice(0,24))cell(facts,caption,number(count));
          if(facts.childElementCount)card.append(facts);
          else card.append(text('p','Available; no count detail reported.'));
        }else card.append(text('p','Available; no count detail reported.'));
        sources.append(card);
      }
    }else sources.append(text('p','Source counts were not reported.'));
    const revenue=data.revenue;
    if(isRecord(revenue)){
      const revenueCard=text('section','','assessment');
      revenueCard.append(text('h3','Verified revenue records'));
      if(revenue.available!==true)revenueCard.append(text('p','Revenue records are unavailable. This does not mean no revenue.'));
      else{
        if(revenue.basis)revenueCard.append(text('p',str(revenue.basis)));
        if(revenue.from&&revenue.to)revenueCard.append(text('p','Reported period: '+str(revenue.from)+' to '+str(revenue.to)));
        if(revenue.truncated===true)revenueCard.append(text('p','This report is incomplete; more records fall in the period.','issue'));
        if(Number.isFinite(revenue.unresolvedCount))revenueCard.append(text('p','Unresolved records: '+number(revenue.unresolvedCount)));
        const records=list(revenue.byCurrencyDate);
        if(!records.length)revenueCard.append(text('p','No verified revenue rows in the reported period.'));
        for(const entry of records.slice(0,24)){
          if(!isRecord(entry))continue;
          const values=text('dl','','facts');
          cell(values,'Date',str(entry.date));
          cell(values,'Verified gross',money(entry.verifiedGrossCents,entry.currency));
          cell(values,'Verified refunds',money(entry.verifiedRefundCents,entry.currency));
          cell(values,'Net',money(entry.netCents,entry.currency));
          cell(values,'Excluded records',number(entry.excludedCount));
          revenueCard.append(values);
        }
      }
      issues.append(revenueCard);
    }
    for(const action of list(data.actions).slice(0,20)){
      if(!isRecord(action))continue;
      const row=text('div','','issue');row.append(text('strong',str(action.label,'Follow-up')));
      if(action.detail)row.append(text('p',str(action.detail)));
      issues.append(row);
    }
    by('overview-status').textContent=data.checkedAt?'Checked '+date(data.checkedAt):'Latest available records';
  }
  function renderJobs(){
    const container=by('jobs');
    container.replaceChildren();
    for(const job of jobs){
      if(!isRecord(job)||typeof job.id!=='string')continue;
      const item=text('li');const button=text('button',str(job.title,'Untitled job'),'job-choice');
      button.type='button';
      button.setAttribute('aria-current',String(job.id===selectedId));
      button.append(text('small',[label(job.industry),label(job.state??job.status)].join(' · ')));
      button.addEventListener('click',()=>selectJob(job.id,true));
      item.append(button);container.append(item);
    }
    by('queue-status').textContent=jobs.length?number(jobs.length)+' jobs shown.':'No customer jobs in this list.';
  }
  function addList(parent,title,rows){
    const parsed=list(rows).map(value=>typeof value==='string'?(title==='Flags'?label(value):value):isRecord(value)?str(value.message??value.label??value.detail??value.code,''):'').filter(Boolean);
    if(!parsed.length)return;
    const ul=text('ul','','list');
    for(const row of parsed)ul.append(text('li',row));
    parent.append(text('h4',title),ul);
  }
  function assessmentContent(job){
    const section=text('section','','assessment'), a=job.assessment;
    section.append(text('h3','Manager assessment'));
    if(!isRecord(a)){section.append(text('p','No assessment yet. Run the assessment before deciding whether to publish.'));return section;}
    section.append(text('p',label(a.decision),'decision'));
    const facts=text('dl','','facts');
    cell(facts,'Labor',money(a.laborCents));
    cell(facts,'Total project value',money(a.projectCents));
    cell(facts,'Complexity',label(a.complexity));
    cell(facts,'Materials supplied by',label(a.materialsSource));
    section.append(facts);
    if(typeof a.rationale==='string')section.append(text('p',a.rationale,'preline'));
    else addList(section,'Reasoning',a.rationale);
    addList(section,'Flags',a.flags);
    addList(section,'Questions to resolve',a.questions);
    return section;
  }
  function renderDetail(job,audit){
    const panel=by('job-detail');
    panel.replaceChildren();
    const facts=text('dl','','facts');
    cell(facts,'Division',label(job.industry));
    cell(facts,'State',label(job.state??job.status));
    cell(facts,'Updated',date(job.updatedAt));
    panel.append(text('h3',str(job.title,'Untitled job')),facts,text('p',str(job.description,'No description provided.'),'preline'));
    if(typeof job.measurements==='string'&&job.measurements.trim()){
      panel.append(text('h3','Measurements'),text('p',job.measurements,'preline'));
    }else if(isRecord(job.measurements)||Array.isArray(job.measurements)){
      const sizes=text('dl','','facts');
      for(const [key,value] of Object.entries(job.measurements).slice(0,25)){
        const qty=isRecord(value)&&Number.isFinite(value.value)?value.value+' '+str(value.unit,''):scalar(value);
        cell(sizes,label(key),qty);
      }
      panel.append(text('h3','Measurements'),sizes);
    }
    if(typeof job.clarification==='string'&&job.clarification.trim())panel.append(text('h3','Customer clarification'),text('p',job.clarification,'preline'));
    const attachments=list(job.files).filter(file=>isRecord(file)&&typeof file.id==='string'&&!['.','..'].includes(file.id));
    panel.append(text('h3','Customer-provided files'));
    if(!attachments.length)panel.append(text('p','No files attached.'));
    else{
      const files=text('ul','','list');
      for(const file of attachments){
        const item=text('li'), link=text('a',str(file.name,'Open attached file'));
        link.href=root+'/jobs/'+encodeURIComponent(job.id)+'/files/'+encodeURIComponent(file.id);
        link.target='_blank';link.rel='noopener noreferrer';
        item.append(link);
        if(typeof file.type==='string')item.append(document.createTextNode(' · '+file.type));
        files.append(item);
      }
      panel.append(files);
    }
    panel.append(assessmentContent(job));
    renderRouting(panel,job);
    renderActions(panel,job);
    panel.append(text('h3','Review history'));
    if(!list(audit).length)panel.append(text('p','No actions recorded.'));
    for(const row of list(audit).slice(0,40)){
      if(!isRecord(row))continue;
      const event=text('article','','record');
      event.append(text('strong',label(row.action??row.type??row.event??'Owner action')));
      if(row.state)event.append(text('p','State: '+label(row.state)));
      if(row.at??row.createdAt??row.created_at)event.append(text('p',date(row.at??row.createdAt??row.created_at)));
      if(typeof row.note==='string'&&row.note)event.append(text('p',row.note,'preline'));
      panel.append(event);
    }
  }
  async function selectJob(id,focus=false,preserve=false){
    const ticket=++selection;
    selectedId=id;renderJobs();
    if(!preserve)by('job-detail').replaceChildren();
    jobStatus('Loading private job details…');
    if(focus)by('job-panel').focus({preventScroll:false});
    try{
      const data=await api('/jobs/'+encodeURIComponent(id));
      if(ticket!==selection||locked)return;
      if(!isRecord(data.job)||data.job.id!==id)throw new Error('The job details could not be verified.');
      renderDetail(data.job,data.audit??data.job.audit);
      jobStatus('Job ready for review.');
    }catch(error){
      if(ticket!==selection||locked)return;
      by('job-detail').replaceChildren();
      jobStatus(error.message);
    }
  }
  async function refreshJobs(){
    const ticket=++activeList;
    by('queue-status').textContent='Loading the job queue…';
    try{
      const data=await api('/jobs');
      if(ticket!==activeList||locked)return;
      if(!Array.isArray(data.jobs))throw new Error('The job list could not be verified.');
      jobs=data.jobs;
      renderJobs();
      return true;
    }catch(error){
      if(ticket===activeList&&!locked)by('queue-status').textContent=error.message;
      return false;
    }
  }
  async function refreshOverview(){
    by('overview-status').textContent='Loading the operations overview…';
    try{
      const data=await api('/overview');
      if(locked)return false;
      const overview=isRecord(data.report)?data.report:data;
      if(!isRecord(overview.packageCoverage)&&!isRecord(overview.metrics)&&!Array.isArray(overview.packages))throw new Error('The operations overview could not be verified.');
      renderOverview(data);
      return true;
    }catch(error){if(!locked&&!error.stale)by('overview-status').textContent=error.message;return false;}
  }
  async function load(){
    locked=false;const generation=++workspaceGeneration;
    by('owner-sign-in').hidden=true;
    by('reload-all').disabled=true;
    pageStatus('Checking owner access…');
    const results=await Promise.all([refreshOverview(),refreshJobs()]);
    if(generation!==workspaceGeneration||locked){by('reload-all').disabled=false;return;}
    by('reload-all').disabled=false;by('reload-all').hidden=false;
    if(results.some(Boolean)){
      by('workspace').hidden=false;by('jump-jobs').hidden=false;
      pageStatus(results.every(Boolean)?'Owner access verified.':'Owner access verified. Some records could not be loaded.');
      if(selectedId)await selectJob(selectedId,false,true);
    }else{
      by('workspace').hidden=true;by('jump-jobs').hidden=true;
      pageStatus('Could not load the operations workspace. No changes made.');
    }
  }
  by('reload-all').addEventListener('click',load);

  function renderRouting(panel,job){
    const r=job.assessment?.routing;
    if(!r||typeof r.division!=='string')return;
    const labelText={'hold':'Hold','site-a':'Construction Site A review','site-b':'Construction Site B review','automotive':'Automotive review'};
    const route={'contractor-contractor1':'Contractor 1','contractor-contractor2':'Contractor 2','contractor-contractor3':'Contractor 3'};
    panel.append(text('h3','Routing recommendation'),text('p',(labelText[r.division]||'Owner review')+(route[r.boardKey]?' · '+route[r.boardKey]:'')));
    if(r.rationale)panel.append(text('p',r.rationale));
  }
  function renderActions(panel,job){
    const status=job.state??job.status;
    const allowed=list(job.allowedActions??job.actions).filter(a=>typeof a==='string');
    const actionMap=isRecord(job.allowedActions)?job.allowedActions:null;
    const haveRules=!!actionMap||Array.isArray(job.allowedActions)||Array.isArray(job.actions);
    const nonterminal=['pending','reviewed','needs_info','screening_failed','membership_required'].includes(status);
    const assessment=job.assessment;
    const maybePublish=['reviewed','membership_required'].includes(status) && ['free','paid'].includes(assessment?.decision) && job.canPublish!==false;
    const permits=action=>nonterminal && (action!=='publish'||maybePublish) && (!haveRules||
      (Array.isArray(job.allowedActions)||Array.isArray(job.actions)?allowed.includes(action):actionMap?.[action]===true));
    if(!Number.isSafeInteger(job.version)||(!['assess','publish','request-info','reject'].some(permits))){
      panel.append(text('p','No review actions are available for this job.'));return;
    }
    const section=text('section');section.append(text('h3','Owner decision'));
    const noteLabel=text('label','Review note');
    noteLabel.htmlFor='owner-note';
    const note=text('textarea');note.id='owner-note';note.maxLength=600;note.setAttribute('aria-describedby','owner-note-help');
    note.value=drafts.get(job.id)??'';
    note.addEventListener('input',()=>drafts.set(job.id,note.value));
    const guidance=text('p','Include a question to request information or a reason to reject. For a document you reviewed, include a brief summary of the verified scope and measurements before running the assessment. Keep private contact details out of notes. No messages are sent automatically.','action-help');
    guidance.id='owner-note-help';section.append(noteLabel,note,guidance);
    const controls=text('div','','controls');
    const captions={assess:'Run assessment',publish:'Publish job','request-info':'Request information',reject:'Reject job'};
    for(const action of Object.keys(captions)){
      if(!permits(action))continue;
      const button=text('button',captions[action],'button '+(action==='reject'?'reject':action==='publish'?'':'secondary'));
      button.type='button';
      button.addEventListener('click',()=>submitAction(action,job,note,controls));
      controls.append(button);
    }
    section.append(controls);
    panel.append(section);
    if(job.industry==='construction'&&nonterminal)renderSiteBHandoff(panel,job);
  }
  function renderSiteBHandoff(panel,job){
   const detail=text('details'), form=text('form');detail.append(text('summary','Hand off to the matching Construction plan'),
    text('p','Use this when the app needs your judgment. Confirm the range and anonymous scope; the server chooses one matching board in the selected track. If the customer still needs membership, the job waits privately.'),form);
   function field(name,caption,entries){
    const label=text('label',caption+' '),input=text(entries?'select':'input');
    input.name=name;input.required=true;
    if(entries)for(const [v,c] of entries){const o=text('option',c);o.value=v;input.append(o);}
    label.append(input);form.append(label);return input;
   }
   field('track','Construction track',[['','Choose'],['site-a','Site A handyman scope'],['site-b','Site B larger construction scope']]);
   const labor=field('labor','Reviewed labor cost ($)'), amount=field('project','Reviewed total project value ($)');
   labor.inputMode=amount.inputMode='decimal';
   field('complexity','Work complexity',[['','Choose'],['basic','Basic'],['complex','More involved']]);
   field('materialsSource','Materials provider',[['','Choose'],['professional','Professional'],['customer','Customer'],['none','No materials']]);
   field('estimateFormat','Estimate detail',[['','Choose'],['standard','Standard'],['semi-complex','Scope, labor and materials breakdown'],['detailed-itemized','Detailed itemized']]);
   field('title','Anonymous board title').maxLength=100;field('city','City only').maxLength=80;field('scope','Anonymous summary').maxLength=1200;
   const label=text('label'), check=text('input');check.type='checkbox';check.name='privacy';check.required=true;
   label.append(check,' I verified that no name, street address or contact detail is in the summary.');form.append(label);
   const submit=text('button','Confirm job handoff','button');submit.type='submit';form.append(submit);
   form.addEventListener('submit',async e=>{
    e.preventDefault();
    if(actionBusy||locked||selectedId!==job.id)return;
    const data=Object.fromEntries(new FormData(form)), cents=x=>/^\d{1,8}(?:\.\d{1,2})?$/.test(x)?Math.round(Number(x)*100):null;
    const laborCents=cents(data.labor),projectCents=cents(data.project);
    if(!laborCents||!projectCents){jobStatus('Enter verified dollar amounts.');return;}
    actionBusy=true;submit.disabled=true;
    try{
     const input={version:job.version,laborCents,projectCents,complexity:data.complexity,materialsSource:data.materialsSource,
      estimateFormat:data.estimateFormat,title:data.title,city:data.city,scope:data.scope,privacyReviewed:check.checked};
     const result=data.track==='site-a'?await api('/owner/handoff',{base:'/api/site-a',method:'POST',body:{...input,jobId:job.id,handymanScope:true}}):
      await api('/jobs/'+encodeURIComponent(job.id)+'/site-b-handoff',{method:'POST',body:input});
     const board=result.boardKey==='construction-professional'?'Site A Professional':result.boardKey==='construction-elite'?'Site A Elite':'Contractor '+result.boardKey.slice(-1);
     await refreshJobs();await selectJob(job.id);
     jobStatus(result.job.state==='membership_required'?'Saved for '+board+'. It will stay private until membership is verified.':'Visible only on the '+board+' board.');
    }catch(e){if(!locked)jobStatus(e.message);}finally{actionBusy=false;submit.disabled=false;}
   });
   panel.append(detail);
  }
  async function submitAction(action,job,note,controls){
    if(actionBusy||selectedId!==job.id||locked)return;
    const reviewNote=note.value.trim();
    if(action==='request-info'&&reviewNote.length<8){jobStatus('Enter the information you need before requesting it.');note.focus();return;}
    if(action==='reject'&&reviewNote.length<4){jobStatus('Enter a reason for the audit record before rejecting.');note.focus();return;}
    if(action==='publish'&&!window.confirm('Publish this job now? Eligible professionals may be able to see it.'))return;
    if(action==='reject'&&!window.confirm('Reject this job now?'))return;
    actionBusy=true; controls.querySelectorAll('button').forEach(b=>{b.disabled=true;}); by('reload-all').disabled=true;
    let confirmation;
    try{
      jobStatus('Saving owner decision…');
      const body={version:job.version};
      if(reviewNote)body.note=reviewNote;
      const outcome=await api('/jobs/'+encodeURIComponent(job.id)+'/'+action,{method:'POST',body});
      if(outcome.ok!==true)throw new Error('The decision could not be verified. Refresh before trying again.');
      drafts.delete(job.id);
      const assessmentMessage=outcome.job?.state==='screening_failed'?'Assessment unavailable. The job is still private.':
        outcome.job?.state==='needs_info'?'Assessment recorded. Clarify the flagged information before publishing.':'Assessment completed.';
      const reports={assess:assessmentMessage,publish:'Job published.', 'request-info':'Information request recorded. No message was sent by this page.',reject:'Job rejected.'};
      confirmation=reports[action];
      await refreshJobs();
      if(selectedId===job.id&&!locked){
        await selectJob(job.id);
        if(by('job-status').textContent==='Job ready for review.') jobStatus(confirmation);
        else jobStatus(confirmation+' Refresh to load the updated details.');
      }
    }catch(error){
      if(!locked&&selectedId===job.id){
        if(error.status===409){
          await refreshJobs();await selectJob(job.id);
          jobStatus(error.message+' Your note was kept.');
        }else jobStatus(error.message);
      }
    }finally{
      actionBusy=false;by('reload-all').disabled=false;
      controls.querySelectorAll('button').forEach(b=>{b.disabled=false;});
    }
  }
  load();
})();

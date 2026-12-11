// Imported by the private Manager only after its existing owner/proxy authorization.
const allowedSources=new Set(['command-center','standalone','proconnect-two']);
const ROOT='https://proconnect-admin.internal/api/proconnect-admin';
const id=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const routes={
 'proconnect-admin-overview':'/overview',
 'proconnect-admin-queue':'/jobs',
 'proconnect-admin-daily':'/daily',
 'proconnect-admin-assess':null
};
const headers={'content-type':'application/json; charset=utf-8','cache-control':'private, no-store',
 'x-content-type-options':'nosniff','referrer-policy':'no-referrer'};
const emit=(data,status=200)=>new Response(JSON.stringify(data),{status,headers});
const fail=(reason,status)=>emit({error:reason},status);
const text=(v,n)=>typeof v==='string'?v.slice(0,n):'';
const int=n=>Number.isSafeInteger(n)&&n>=0?n:null;
const allowedStates=new Set(['pending','screening_failed','needs_info','reviewed','membership_required','published','rejected']);
async function boundedJSON(response){
 const reader=response.body?.getReader();
 if(!reader)throw Error('No body');
 let size=0,raw='';
 const decode=new TextDecoder();
 for(;;){
   const {value,done}=await reader.read();if(done)break;
   if((size+=value.byteLength)>262144){await reader.cancel();throw Error('Over limit');}
   raw+=decode.decode(value,{stream:true});
 }
 return JSON.parse(raw+decode.decode());
}
function issueSummary(v){
 return Array.isArray(v)?v.slice(0,30).map(i=>({title:text(i?.title,140),detail:text(i?.detail,380),count:int(i?.count)})).filter(i=>i.title):[];
}
export async function managerProConnectAction(env,source,data){
 const action=data?.action;
 if(!Object.hasOwn(routes,action))return null;
 if(!allowedSources.has(source))return fail('This integration requires the private owner workspace.',403);
 if(env.DOT_MANAGER_REPORTS_ONLY==='1'&&!['proconnect-admin-overview','proconnect-admin-daily'].includes(action))
   return fail('Only read-only ProConnect reports are available.',403);
 if(env.DOT_MANAGER_PROCONNECT_ENABLED!=='1'||typeof env.PROCONNECT_ADMIN?.fetch!=='function'||
    typeof env.DOT_MANAGER_ADMIN_SECRET!=='string'||!/^[a-f0-9]{64}$/.test(env.DOT_MANAGER_ADMIN_SECRET))
   return fail('ProConnect Operations is not connected in this workspace.',503);
 const assess=action==='proconnect-admin-assess';
 const keys=Object.keys(data).sort().join(',');
 if((!assess&&keys!=='action')||(assess&&(keys!=='action,jobId,version'||!id.test(data.jobId||'')||
     !Number.isSafeInteger(data.version)||data.version<1)))return fail('Choose a valid job and review revision.',400);
 const path=assess?'/jobs/'+data.jobId+'/assess':routes[action];
 try{
  const req=new Request(ROOT+path,{method:assess?'POST':'GET',redirect:'manual',
   headers:{authorization:'Bearer '+env.DOT_MANAGER_ADMIN_SECRET,...(assess?{'content-type':'application/json','origin':'https://proconnect-admin.internal'}:{})},
   body:assess?JSON.stringify({version:data.version}):undefined});
  const response=await env.PROCONNECT_ADMIN.fetch(req);
  if(response.status===404)return fail('That review is no longer available.',404);
  if(response.status===409)return fail('The review changed or is already running. Refresh the queue.',409);
  if(!response.ok||response.redirected)return fail('Could not verify the ProConnect connection.',503);
  const dataOut=await boundedJSON(response);
  if(action==='proconnect-admin-overview'){
    if(typeof dataOut.checkedAt!=='string'||!dataOut.packageCoverage||!Array.isArray(dataOut.issues))throw Error('Bad overview');
    return emit({report:{
      checkedAt:text(dataOut.checkedAt,64),packageCoverage:{
        expectedSlots:int(dataOut.packageCoverage.expectedSlots),identifiedSlots:int(dataOut.packageCoverage.identifiedSlots),
        unverifiedSlots:int(dataOut.packageCoverage.unverifiedSlots)
      },issues:issueSummary(dataOut.issues),
      actions:Array.isArray(dataOut.actions)?dataOut.actions.slice(0,25).map(i=>({label:text(i?.label,140),detail:text(i?.detail,380)})).filter(i=>i.label):[]
    }});
  }
  if(action==='proconnect-admin-daily'){
    if(dataOut.ok!==true||!Array.isArray(dataOut.reports))throw Error('Reports unavailable');
    return emit({reports:dataOut.reports.slice(0,14).map(r=>({
      date:text(r?.date,12),checkedAt:text(r?.checkedAt,64),
      alerts:Array.isArray(r?.alerts)?r.alerts.slice(0,30).map(x=>({code:text(x?.code,70),count:int(x?.count)})):[],
      unavailableSources:Array.isArray(r?.unavailableSources)?r.unavailableSources.slice(0,30).map(x=>text(x,64)):[]
    }))});
  }
  if(action==='proconnect-admin-queue'){
    if(!Array.isArray(dataOut.jobs))throw Error('Bad jobs');
    return emit({jobs:dataOut.jobs.slice(0,100).filter(j=>id.test(j?.id||'')&&allowedStates.has(j.state)&&int(j.version)>0)
      .map(j=>({id:j.id,title:text(j.title,100),industry:text(j.industry,24),state:j.state,version:j.version,updatedAt:text(j.updatedAt,64)}))});
  }
  if(dataOut.ok!==true||!allowedStates.has(dataOut.job?.state)||int(dataOut.job?.version)===null)throw Error('Bad review');
  const j=dataOut.job,a=j.assessment;
  return emit({ok:true,job:{id:data.jobId,state:j.state,version:j.version,assessment:a?{
   decision:['free','paid','hold'].includes(a.decision)?a.decision:null,
   laborCents:int(a.laborCents),projectCents:int(a.projectCents),
   routing:a.routing?{division:text(a.routing.division,24),boardKey:text(a.routing.boardKey,40)}:null,
   questions:Array.isArray(a.questions)?a.questions.slice(0,8).map(s=>text(s,240)):[],rationale:text(a.rationale,380)
  }:null}});
 }catch{return fail('Could not verify the ProConnect connection.',503);}
}

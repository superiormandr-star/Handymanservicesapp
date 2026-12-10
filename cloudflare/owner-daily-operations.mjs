import {sessionAuthorized} from './opportunity.mjs';
import {readDotDailyReports,recordDotDailyReport} from './dot-daily-operations.mjs';

const headers={'cache-control':'private, no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer','x-robots-tag':'noindex, nofollow'};
const reply=(body,status)=>Response.json(body,{status,headers});
export async function ownerDailyOperations(request,env,url){
 const api=url.pathname==='/api/owner/daily-operations';
 if(!api&&!['/owner-daily-operations','/owner-daily-operations/','/owner-daily-operations.html'].includes(url.pathname))return null;
 if(env.DOT_DAILY_OPERATIONS_ENABLED!=='1')return reply({error:'Not found.'},404);
 if(!['GET',...(api?['POST']:[])].includes(request.method))return reply({error:'Method not allowed.'},405);
 try{
  if(!await sessionAuthorized(request,env)){
   if(!api)return new Response(null,{status:303,headers:{...headers,location:'/manager-workspace'}});
   return reply({error:'Sign in as owner to open daily operations.'},401);
  }
  if(!api){
   const response=await env.ASSETS.fetch(new Request(new URL('/owner-daily-operations.html',url)));
   const h=new Headers(response.headers);
   for(const [k,v] of Object.entries(headers))h.set(k,v);
   return new Response(response.body,{status:response.status,headers:h});
  }
  if(request.method==='POST'){
   // The established session check requires a same-origin request and owner header for writes.
   const report=await recordDotDailyReport(env);
   if(!report.ok)return reply({error:'The report is temporarily unavailable.'},503);
  }
  const result=await readDotDailyReports(env);
  return result.ok?reply(result,200):reply({error:'The report is temporarily unavailable.'},503);
 }catch{return reply({error:'The report is temporarily unavailable.'},503);}
}

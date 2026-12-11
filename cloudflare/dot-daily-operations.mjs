import {dotAdminReport} from './dot-admin-report.mjs';

// These helpers do not authorize users. Wire reads only behind the authenticated owner/Manager entry points.
const LIMIT=14;
const tz=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'});
const operationalDate=now=>{
  const parts=Object.fromEntries(tz.formatToParts(now).map(({type,value})=>[type,value]));
  return [parts.year,parts.month,parts.day].join('-');
};
const sourceNames=['members','billing','renewals','assignedSiteB','credits','siteB','siteBBoards','jobScreening','jobs','estimates','ratings','siteBEstimates','perProject','businessManagement','assigned','appointments','perProjectDeadlines','licenseReview','screeningRisk','complaints','revenue'];
const alertCodes=[
  'catalog-unverified','unmapped-memberships','paid-through-passed','paid-through-missing','credits-mode-unknown',
  'complaints-open','billing-failed','billing-pending','credit-cycles-missing','credit-cycles-overlap','credit-balances-unknown',
  'credit-overdrawn','site-b-cycle-missing','site-b-cycle-ambiguous','site-b-over-ceiling','site-b-overdrawn',
  'routine-site-b-review','job-screening-pending','job-screening-failed','job-screening-risk','job-screening-needs-info',
  'job-screening-membership-required','license-review','license-expired','bid-task-overdue','bid-deadlines-soon',
  'per-project-requests','management-requests','ratings-under-three','source-unavailable','revenue-unresolved',
];
const flag=env=>['1','true'].includes(env?.DOT_DAILY_OPERATIONS_ENABLED);
const failed=reason=>({ok:false,reason});
const cleanSources=sources=>sourceNames.filter(s=>sources.includes(s));
function cleanAlerts(issues){
  return alertCodes.flatMap(code=>{
    const issue=issues.find(row=>row?.code===code);
    return issue?[{code,count:Number.isSafeInteger(issue.count)&&issue.count>=0?issue.count:null}]:[];
  });
}

export async function recordDotDailyReport(env,{now=new Date()}={}){
  if(!flag(env))return failed('disabled');
  if(!env.DB)return failed('unavailable');
  try{
    const date=operationalDate(now), checkedAt=now.toISOString();
    // Fail before running aggregate queries if the additive schema is absent.
    const existing=await env.DB.prepare('SELECT operational_date FROM dot_daily_operations WHERE operational_date=?').bind(date).first();
    if(existing)return {ok:true,created:false,date};
    const report=await dotAdminReport(env,{now});
    const unavailableSources=sourceNames.filter(s=>!(s==='revenue'?report.revenue:report.sources[s])?.available);
    // Do not freeze an entirely unavailable snapshot for the day; allow scheduled retry.
    if(unavailableSources.length===sourceNames.length)return failed('unavailable');
    const issues=report.issues.filter(issue=>issue.code!=='source-unavailable');
    if(unavailableSources.length)issues.push({code:'source-unavailable',count:unavailableSources.length});
    const result=await env.DB.prepare(`INSERT INTO dot_daily_operations(operational_date,checked_at,alerts_json,unavailable_sources_json)
      VALUES(?,?,?,?) ON CONFLICT(operational_date) DO NOTHING`).bind(date,checkedAt,JSON.stringify(cleanAlerts(issues)),JSON.stringify(unavailableSources)).run();
    if(result?.success!==true||![0,1].includes(result.meta?.changes))return failed('unavailable');
    return {ok:true,created:result.meta.changes===1,date};
  }catch{return failed('unavailable');}
}

export async function readDotDailyReports(env){
  if(!flag(env))return failed('disabled');
  if(!env.DB)return failed('unavailable');
  try{
    const result=await env.DB.prepare(`SELECT operational_date, checked_at, alerts_json, unavailable_sources_json
      FROM dot_daily_operations ORDER BY operational_date DESC LIMIT ${LIMIT}`).all();
    if(result?.success===false||!Array.isArray(result?.results))return failed('unavailable');
    const reports=result.results.map(row=>{
      if(!/^\d{4}-\d{2}-\d{2}$/.test(row.operational_date)||new Date(row.checked_at).toISOString()!==row.checked_at||
        operationalDate(new Date(row.checked_at))!==row.operational_date)throw new Error('Invalid daily snapshot');
      const alerts=JSON.parse(row.alerts_json),sources=JSON.parse(row.unavailable_sources_json);
      if(!Array.isArray(alerts)||!Array.isArray(sources))throw new Error('Invalid daily snapshot');
      return {date:row.operational_date,checkedAt:row.checked_at,alerts:cleanAlerts(alerts),unavailableSources:cleanSources(sources)};
    });
    return {ok:true,reports};
  }catch{return failed('unavailable');}
}

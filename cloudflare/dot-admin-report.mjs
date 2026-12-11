import {getDotEstimateFeedbackSummary} from './dot-estimate-feedback.mjs';
import { CONTRACTOR_PACKAGES } from '../public/dot-contractor-estimate.mjs';
// Read-only aggregate report. The caller must enforce the existing owner/manager gate.
// Do not join independent billing ledgers or expose identities, notes, receipts or route credentials.
const known=[
 ['Customer',null,'Customer posting membership','approved'],
 ['Site A','construction-essential','Essential','source-only'],
 ['Site A','construction-professional','Professional','source-only'],
 ['Site A','construction-elite','Elite','source-only'],
 ['Site B','contractor-contractor1','Contractor 1','approved'],
 ['Site B','contractor-contractor2','Contractor 2','approved'],
 ['Site B','contractor-contractor3','Contractor 3','approved'],
 ['Automotive','automotive-essential','Essential','source-only'],
 ['Automotive','automotive-professional','Professional','source-only'],
 ['Automotive','automotive-elite','Elite','source-only'],
 ['Bids',null,'Opportunity Monitor','approved'],
 ['Bids',null,'Managed Bid Desk','approved'],
 ['Bids',null,'Executive Bid Desk','approved'],
 ['Business Management',null,'Business Management Package','approved']
];
const unbound=['customer','bids-monitor','bids-managed','bids-executive','business-management'];
function catalogMap(raw){
 const identities=new Set(known.map(row=>row[1]).filter(Boolean));
 let config;
 try{config=JSON.parse(raw||'{}');}catch{config={};}
 let index=0;
 return known.map(row=>{
  if(row[1])return row;
  const k=config?.[unbound[index++]];
  if(typeof k!=='string'||!/^[a-z0-9][a-z0-9-]{2,63}$/.test(k)||identities.has(k))return row;
  identities.add(k); return [row[0],k,row[2],row[3]];
 });
}
const statusCases = (field,states) => `CASE WHEN ${field} IN (${states.map(s=>"'"+s+"'").join(',')}) THEN ${field} ELSE 'unknown' END`;
const statusSql=(table,col,states)=>`SELECT ${statusCases(col,states)} AS state, COUNT(*) AS count FROM ${table} GROUP BY 1`;
const n=value=>Number.isSafeInteger(value)&&value>=0?value:0;
const statesResult=rows=>Object.fromEntries(rows.map(r=>[r.state,n(r.count)]));
const statuses=['active','pending','past_due','suspended','canceled','expired'];
const unavailable={available:false,data:null};
async function grouped(db, sql, params=[], map=statesResult) {
  try {
    if(!db)return unavailable;
    const q=db.prepare(sql);
    const reply=await (params.length?q.bind(...params):q).all();
    if(reply?.success===false || !Array.isArray(reply?.results))return unavailable;
    return {available:true,data:map(reply.results)};
  } catch{return unavailable;}
}
const one=rows=>({...rows[0]});
const countByState=(source,state)=>source.available?(source.data[state]??0):null;
const BILLING_BASIS='Verified membership billing projection only; 30 UTC calendar days through the report timestamp. Gross counts positive paid records, refunds count explicit signed deltas. Unresolved rows are excluded and make the affected date/currency net unavailable. Not total platform revenue, bank settlement, or profit.';

const billingQuery=`
 WITH windowed AS (
   SELECT event_key,status,currency,amount_cents,posted_at,
     CASE WHEN currency GLOB '[A-Z][A-Z][A-Z]' THEN currency ELSE NULL END AS safe_currency
   FROM dot_member_billing_records WHERE posted_at>=? AND posted_at<?
 ), wanted AS (SELECT DISTINCT event_key FROM windowed WHERE status IN ('paid','refunded','partially_refunded')),
 frequency AS (
   SELECT b.event_key,COUNT(*) AS n FROM dot_member_billing_records b JOIN wanted w ON w.event_key=b.event_key GROUP BY b.event_key
 ), assessed AS (
   SELECT date(w.posted_at,'unixepoch') AS utc_date,w.safe_currency AS currency,w.amount_cents,
   CASE
     WHEN w.event_key='' OR f.n<>1 OR w.safe_currency IS NULL THEN 'excluded'
     WHEN w.status='paid' AND typeof(w.amount_cents)='integer' AND w.amount_cents>0 THEN 'gross'
     WHEN w.status IN ('refunded','partially_refunded') AND typeof(w.amount_cents)='integer' AND w.amount_cents<0 THEN 'refund'
     ELSE 'excluded'
   END AS disposition
   FROM windowed w LEFT JOIN frequency f ON f.event_key=w.event_key
   WHERE w.status IN ('paid','refunded','partially_refunded')
 )
 SELECT utc_date,currency,
   SUM(CASE WHEN disposition='gross' THEN amount_cents ELSE 0 END) AS gross,
   SUM(CASE WHEN disposition='refund' THEN -amount_cents ELSE 0 END) AS refunds,
   SUM(CASE WHEN disposition='excluded' THEN 1 ELSE 0 END) AS excluded
 FROM assessed GROUP BY utc_date,currency ORDER BY utc_date DESC,currency LIMIT 301`;

const ledgerQuery=`
 WITH used AS (
   SELECT period_id,
    SUM(CASE WHEN source='included' THEN quantity ELSE 0 END) AS used_included,
    SUM(CASE WHEN source='purchased' THEN quantity ELSE 0 END) AS used_purchased
   FROM dot_member_credit_usage GROUP BY period_id
 ), current AS (
   SELECT p.membership_id,COUNT(*) AS periods,
     SUM(CASE WHEN p.included_units IS NULL OR p.purchased_units IS NULL THEN 1 ELSE 0 END) AS unknown,
     SUM(CASE WHEN COALESCE(used_included,0)>p.included_units OR COALESCE(used_purchased,0)>p.purchased_units THEN 1 ELSE 0 END) AS overdrawn
   FROM dot_member_credit_periods p LEFT JOIN used u ON u.period_id=p.id
   WHERE p.period_start<=? AND p.period_end>? GROUP BY p.membership_id
 )
 SELECT COUNT(*) AS activeLedgerMemberships,
   COALESCE(SUM(CASE WHEN c.periods IS NULL THEN 1 ELSE 0 END),0) AS missingCycles,
   COALESCE(SUM(CASE WHEN c.periods>1 THEN 1 ELSE 0 END),0) AS overlappingCycles,
   COALESCE(SUM(CASE WHEN c.unknown>0 THEN 1 ELSE 0 END),0) AS unknownBalances,
   COALESCE(SUM(CASE WHEN c.overdrawn>0 THEN 1 ELSE 0 END),0) AS overdrawnMemberships
 FROM dot_member_subscriptions m LEFT JOIN current c ON c.membership_id=m.id
 WHERE m.status='active' AND m.credit_mode='ledger'`;

const siteBQuery=`
 WITH eligible AS (
   SELECT l.membership_id,COUNT(*) AS valid_cycles,MAX(e.id) AS one_id
   FROM dot_member_site_b_cycles l JOIN dot_contractor_entitlements e ON e.id=l.entitlement_id
   JOIN dot_member_subscriptions m ON m.id=l.membership_id
   WHERE e.contractor_id=m.subject_id AND e.tier=m.package_key AND m.subject_role='contractor'
     AND e.status='active' AND e.period_start<=? AND e.period_end>? GROUP BY l.membership_id
 ), used AS (
   SELECT entitlement_id,COUNT(*) AS used FROM dot_contractor_estimates GROUP BY entitlement_id
 )
 SELECT COUNT(*) AS activeSiteBMemberships,
   COALESCE(SUM(CASE WHEN e.valid_cycles IS NULL THEN 1 ELSE 0 END),0) AS missingExactCycles,
   COALESCE(SUM(CASE WHEN e.valid_cycles>1 THEN 1 ELSE 0 END),0) AS ambiguousCycles,
   COALESCE(SUM(CASE WHEN e.valid_cycles=1 AND COALESCE(u.used,0)>CASE m.package_key
    WHEN 'contractor-contractor1' THEN 7 WHEN 'contractor-contractor2' THEN 6 WHEN 'contractor-contractor3' THEN 12 END THEN 1 ELSE 0 END),0) AS overdrawnMemberships
 FROM dot_member_subscriptions m LEFT JOIN eligible e ON e.membership_id=m.id LEFT JOIN used u ON u.entitlement_id=e.one_id
 WHERE m.status='active' AND m.credit_mode='site_b'`;

export async function dotAdminReport(env,{now=new Date()}={}) {
  const checkedAt=now.toISOString(), sec=Math.floor(now.getTime()/1000);
  const start=new Date(now);start.setUTCHours(0,0,0,0);start.setUTCDate(start.getUTCDate()-29);
  const from=start.toISOString(), fromSec=Math.floor(start.getTime()/1000);
  const db=env?.DB, catalog=catalogMap(env?.DOT_ADMIN_PACKAGE_MAP_JSON), keys=catalog.map(r=>r[1]).filter(Boolean);
  const next7=new Date(now.getTime()+7*86400000).toISOString();
  const queries={
    members:[`SELECT CASE WHEN package_key IN (${keys.map(()=>'?').join(',')}) THEN package_key ELSE 'unmapped' END AS package,
      ${statusCases('status',statuses)} AS state, COUNT(*) AS count,
      SUM(CASE WHEN status='active' AND paid_through_at IS NOT NULL AND paid_through_at<=? THEN 1 ELSE 0 END) AS expiredActive,
      SUM(CASE WHEN status='active' AND paid_through_at IS NULL THEN 1 ELSE 0 END) AS activeWithoutPaidThrough,
      SUM(CASE WHEN status='active' AND credit_mode='unknown' THEN 1 ELSE 0 END) AS activeWithUnknownCredits
      FROM dot_member_subscriptions GROUP BY 1,2`,[...keys,sec],rows=>rows],
    billing:[`SELECT ${statusCases('status',['paid','refunded','partially_refunded','failed','pending'])}
      AS state,COUNT(*) AS count FROM dot_member_billing_records WHERE posted_at>=? AND posted_at<? GROUP BY 1`,[fromSec,sec+1]],
    credits:[ledgerQuery,[sec,sec],one],
    renewals:["SELECT COUNT(*) AS nextSevenDays FROM dot_member_subscriptions WHERE status='active' AND next_billing_at BETWEEN ? AND ?",[sec,sec+604800],one],
    assignedSiteB:['SELECT COUNT(*) AS selections FROM dot_contractor_selections',[],one],
    siteB:[siteBQuery,[sec,sec],one],
    siteBBoards:["SELECT COUNT(*) AS routed,COALESCE(SUM(CASE WHEN value_cents>CASE tier WHEN 'contractor-contractor1' THEN 4000000 WHEN 'contractor-contractor2' THEN 20000000 WHEN 'contractor-contractor3' THEN 50000000 ELSE 0 END THEN 1 ELSE 0 END),0) AS overCeiling FROM dot_contractor_board_jobs",[],one],
    jobScreening:[statusSql('dot_job_screening','state',['pending','reviewed','needs_info','membership_required','published','rejected','screening_failed'])],
    jobs:[statusSql('spc2_jobs','status',['open','closed','completed','cancelled','canceled','awarded','selected','pending_screening'])],
    estimates:[statusSql('spc2_estimate_records','estimate_status',['draft','submitted','sent','approved','accepted','rejected','declined','withdrawn','invoiced'])],
    ratings:['SELECT COUNT(*) AS ratings,COALESCE(SUM(CASE WHEN stars<3 THEN 1 ELSE 0 END),0) AS underThree FROM dot_contractor_ratings',[],one],
    siteBEstimates:['SELECT COUNT(*) AS estimates FROM dot_contractor_estimates',[],one],
    perProject:[statusSql('spc2_dot_per_project_requests','status',['requested','in-progress','awarded','not-awarded','withdrawn'])],
    businessManagement:[statusSql('spc2_business_management_intake','status',['requested','reviewed','closed'])],
    assigned:[statusSql('spc2_manager_assignments','status',['active','waiting','closed'])],
    appointments:["SELECT COUNT(*) AS pending,COALESCE(SUM(CASE WHEN due_at>=? AND due_at<=? THEN 1 ELSE 0 END),0) AS nextSevenDays,COALESCE(SUM(CASE WHEN due_at IS NOT NULL AND due_at<? THEN 1 ELSE 0 END),0) AS overdue FROM spc2_manager_tasks WHERE status='open' AND (kind='deadline' OR bid_id IS NOT NULL)",[checkedAt,next7,checkedAt],one],
    perProjectDeadlines:["SELECT COUNT(*) AS pending,COALESCE(SUM(CASE WHEN bid_due_date>=? AND bid_due_date<=? THEN 1 ELSE 0 END),0) AS nextSevenDays FROM spc2_dot_per_project_requests WHERE status IN ('requested','in-progress') AND bid_due_date IS NOT NULL",[checkedAt.slice(0,10),next7.slice(0,10)],one],
    licenseReview:env?.DOT_SITE_B_OPEN_ENROLLMENT==='1'?['SELECT COUNT(*) AS profiles, 0 AS pendingReview, 0 AS expiredApproved FROM dot_contractor_profiles',[],one]:["SELECT COUNT(*) AS profiles,COALESCE(SUM(CASE WHEN review_state='pending' THEN 1 ELSE 0 END),0) AS pendingReview,COALESCE(SUM(CASE WHEN review_state='approved' AND license_until<=? THEN 1 ELSE 0 END),0) AS expiredApproved FROM dot_contractor_profiles",[sec],one],
    routineExceptions:["SELECT COUNT(*) AS n FROM dot_job_screening WHERE state='reviewed' AND last_actor='manager' AND json_extract(declared_json,'$.routineBoardConsent')=1",[],one],
    screeningRisk:["SELECT count(*) AS flagged FROM dot_job_screening WHERE state IN ('needs_info','screening_failed') AND EXISTS(SELECT 1 FROM json_each(assessment_json,'$.flags') WHERE value IN ('possible_split','possible_undervaluation','conflicting_scope'))",[],one],
    revenue:[billingQuery,[fromSec,sec+1],rows=>rows]
  };
  const {revenue:rev,...sources}=Object.fromEntries(await Promise.all(Object.entries(queries).map(async ([k,[s,p,m]])=>[k,await grouped(db,s,p,m)])));
  try{
    const f=env?.DOT_ESTIMATE_FEEDBACK==='1'?await getDotEstimateFeedbackSummary(env):null;
    sources.complaints=f?{available:true,data:f}:{available:false,data:null};
  }catch{sources.complaints={available:false,data:null};}
  const memberRows=sources.members.data??[];
  const total=(selector)=>memberRows.reduce((acc,row)=>acc+n(selector(row)),0);
  const slots=catalog.map(([division,key,label,catalogEvidence])=>{
    const rows=key?memberRows.filter(row=>row.package===key):[];
    const observed=key&&sources.members.available?rows.reduce((a,r)=>a+n(r.count),0):null;
    const terms=key&&Object.hasOwn(CONTRACTOR_PACKAGES,key)?CONTRACTOR_PACKAGES[key]:null;
    return {division,key,label,catalogEvidence,activeCount:observed===null?null:n(rows.find(r=>r.state==='active')?.count),observedCount:observed,
      policy:terms?{maxProjectCents:terms.cap,estimatesPerCycle:terms.limit,exclusiveBoard:true}:null};
  });
  const issues=[],actions=[];
  const issue=(code,title,detail,count=null,severity='attention')=>issues.push({code,title,detail,count,severity});
  const action=(code,label,detail)=>actions.push({code,label,detail});
  const packageCoverage={expectedSlots:14,expectedDivisions:6,identifiedSlots:slots.filter(s=>s.key).length,
    unverifiedSlots:slots.filter(s=>!s.key).length,sourceOnlySlots:slots.filter(s=>s.catalogEvidence==='source-only').length,slots};
  if (packageCoverage.unverifiedSlots) {
    issue('catalog-unverified','Package reconciliation needed','Some package keys or catalog evidence are unresolved. A package row does not verify live billing.',packageCoverage.unverifiedSlots);
    action('catalog','Reconcile the package catalog','Confirm stable package keys and active billing mappings through the approved integration. Do not infer from labels or prices.');
  }
  const metrics=[
    ['unmapped-memberships',total(r=>r.package==='unmapped'?r.count:0),'Unmapped membership records','Memberships with unknown package keys were grouped without exposing their source key.'],
    ['paid-through-passed',total(r=>r.expiredActive),'Active after paid-through date','Review provider-verified status before changing access.'],
    ['paid-through-missing',total(r=>r.activeWithoutPaidThrough),'Active without paid-through information','Confirm the source rather than assuming access ended.'],
    ['credits-mode-unknown',total(r=>r.activeWithUnknownCredits),'Unknown credit rules','Do not recalculate or allocate benefits from unverified terms.'],
    ['complaints-open',sources.complaints.data?.open,'Private complaints await owner review','Review the evidence privately. No enforcement action was taken.'],
    ['billing-failed',countByState(sources.billing,'failed'),'Failed billing records','Verified projection entries in the reporting window; no collection action was taken.'],
    ['billing-pending',countByState(sources.billing,'pending'),'Pending billing records','Pending entries do not count as verified collected revenue.'],
    ['credit-cycles-missing',sources.credits.data?.missingCycles,'Credit cycles unavailable','Active ledger memberships lack a current cycle.'],
    ['credit-cycles-overlap',sources.credits.data?.overlappingCycles,'Overlapping credit cycles','Current credit periods should not overlap.'],
    ['credit-balances-unknown',sources.credits.data?.unknownBalances,'Unknown ledger balances','No balance was assumed for missing values.'],
    ['credit-overdrawn',sources.credits.data?.overdrawnMemberships,'Ledger usage above recorded balance','Review usage and approved allocation without modifying credit records.'],
    ['site-b-cycle-missing',sources.siteB.data?.missingExactCycles,'Site B cycles not matched','The exact active subscription, contractor and tier do not have a verified cycle link.'],
    ['site-b-cycle-ambiguous',sources.siteB.data?.ambiguousCycles,'Site B cycle link ambiguous','More than one exact active cycle was found.'],
    ['site-b-over-ceiling',sources.siteBBoards.data?.overCeiling,'Site B projects exceed their board ceiling','Review routing against the approved per-project limit. No job or permission was changed.'],
    ['site-b-overdrawn',sources.siteB.data?.overdrawnMemberships,'Site B usage above cycle limit','Compared signed estimates to approved 7, 6 and 12 cycle limits for exact package keys.'],
    ['job-screening-pending',countByState(sources.jobScreening,'pending'),'Jobs pending screening','Review pending jobs before posting decisions.'],
    ['job-screening-failed',countByState(sources.jobScreening,'screening_failed'),'Screening unavailable','Retry in the private queue. These jobs are not public.'],
    ['routine-site-b-review',sources.routineExceptions.data?.n,'Construction jobs need a routing decision','Review the scope, estimate format and value. These jobs are still private.'],
    ['job-screening-risk',sources.screeningRisk.data?.flagged,'Scope or valuation needs verification','A screening flag is not a fraud finding. Review the complete job and confirm the details.'],
    ['license-review',sources.licenseReview.data?.pendingReview,'Contractor applications waiting','Verify licensing and eligible classifications before granting access.'],
    ['license-expired',sources.licenseReview.data?.expiredApproved,'Approved profiles with elapsed license date','Reverify evidence. The report does not change eligibility.'],
    ['bid-task-overdue',sources.appointments.data?.overdue,'Overdue bid tasks','Check the original deadline before acting.'],
    ['bid-deadlines-soon',sources.perProjectDeadlines.data?.nextSevenDays,'Saved project deadlines in the next seven days','Request dates come from project records; confirm against the official posting.'],
    ['job-screening-needs-info',countByState(sources.jobScreening,'needs_info'),'Jobs need more information','Review what was missing before publication.'],
    ['job-screening-membership-required',countByState(sources.jobScreening,'membership_required'),'Jobs require membership review','Check the governing rules and verified membership before publication.'],
    ['per-project-requests',countByState(sources.perProject,'requested'),'New Per Project requests','Review scope before starting work; a saved request is not a charge.'],
    ['management-requests',countByState(sources.businessManagement,'requested'),'Business Management intake','Review requested scope and approved onboarding.'],
    ['ratings-under-three',sources.ratings.data?.underThree,'Site B ratings below three stars','Review feedback. No credits or access were changed.']
  ];
  for (const [code,count,title,detail] of metrics)if(n(count)>0)issue(code,title,detail,count);
  if(metrics.some(([code,count])=>/credit|site-b/.test(code)&&n(count)>0))action('review-credits','Review credit and cycle exceptions','Reconcile approved periods, usage and exact account mapping before making changes.');
  if(n(countByState(sources.jobScreening,'pending'))||n(countByState(sources.jobScreening,'needs_info')))action('review-posts','Review the job screening queue','Use the existing job review workflow; this report never publishes jobs.');
  const missing=Object.values(sources).filter(x=>!x.available).length;
  if(missing)issue('source-unavailable','Some sources are unavailable','An unavailable source is not a zero count. Check the rollout configuration and source schemas.',missing,'info');
  const revenue={available:rev.available,from,to:checkedAt,basis:BILLING_BASIS,
    byCurrencyDate:[],unresolvedCount:rev.available?0:null,truncated:false};
  if(rev.available){
    revenue.truncated=rev.data.length>300;
    for(const r of rev.data.slice(0,300)) {
      const valuesSafe=[r.gross,r.refunds,r.excluded].every(v=>Number.isSafeInteger(v)&&v>=0);
      const excluded=n(r.excluded)+(valuesSafe?0:1);
      revenue.unresolvedCount+=excluded;
      if (!r.currency || !r.utc_date) continue;
      const gross=valuesSafe?r.gross:null, refunds=valuesSafe?r.refunds:null;
      revenue.byCurrencyDate.push({date:r.utc_date,currency:r.currency,verifiedGrossCents:gross,verifiedRefundCents:refunds,
        netCents:valuesSafe&&!excluded?gross-refunds:null,excludedCount:excluded});
    }
    if(revenue.unresolvedCount||revenue.truncated){
      issue('revenue-unresolved','Revenue records need reconciliation','Duplicate or invalid event keys, malformed currencies and ambiguous refund amounts were excluded. Net is withheld for affected groups.',revenue.unresolvedCount);
      action('reconcile-billing','Reconcile verified billing records','Confirm stable event IDs and signed refund deltas without altering this read-only report.');
    }
  }
  // Expose only bounded fixed category totals; grouping keys cannot contain arbitrary account data.
  if(sources.members.available)sources.members={available:true,data:{byStatus:statesResult(statuses.map(state=>({state,count:total(r=>r.state===state?r.count:0)}))),unmapped:total(r=>r.package==='unmapped'?r.count:0)}};
  return {checkedAt,packageCoverage,sources,issues,actions,revenue};
}

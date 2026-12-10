// Approved ProConnect application rules; does not replace licensing or program terms.
import { CONTRACTOR_PACKAGES } from '../public/dot-contractor-estimate.mjs';
export const DOT_POLICY_VERSION='spc2-2026-12-10';
const TIER=Object.entries(CONTRACTOR_PACKAGES);
const cents=n=>Number.isSafeInteger(n)&&n>0;
export function recommendDotJobRoute({industry,assessment}={}){
 const hold=(rationale)=>({division:'hold',boardKey:null,ownerReview:true,rationale});
 if(!['construction','automotive'].includes(industry)||!assessment||
  !['free','paid'].includes(assessment.decision)||!cents(assessment.projectCents)||!cents(assessment.laborCents)||
  assessment.laborCents>assessment.projectCents||!['basic','complex'].includes(assessment.complexity)||
  !['customer','none','professional'].includes(assessment.materialsSource))
  return hold('Complete the scope and eligibility review before routing.');
 const genuinelyFree=assessment.complexity==='basic'&&assessment.laborCents<=20000&&assessment.materialsSource!=='professional';
 if((assessment.decision==='free')!==genuinelyFree)return hold('The assessment conflicts with the approved eligibility rule.');
 if(industry==='automotive')return {division:'automotive',boardKey:null,ownerReview:true,
   rationale:'Keep the request in Automotive. Verify the service category, professional eligibility and authorized board before routing.'};
 if(assessment.complexity==='basic'&&assessment.projectCents<=50000)return {division:'site-a',boardKey:null,ownerReview:true,
   rationale:'Possible handyman work. Verify the actual scope and approved Site A membership rules; no automatic board or tier.'};
 const tier=TIER.find(([,terms])=>assessment.projectCents<=terms.cap);
 if(!tier)return hold('This project is above all approved Site B ceilings. Keep it off the contractor boards.');
 return {division:'site-b',boardKey:tier[0],ownerReview:true,
   rationale:'Preliminary contractor track and smallest board ceiling that fits. Confirm scope, licensing and the exact board before posting.'};
}
export function allowedDotSiteBRouting({assessment,requestedTier,boardValueCents}={}){
 const routing=recommendDotJobRoute({industry:'construction',assessment});
 return routing.division==='site-b'&&Object.hasOwn(CONTRACTOR_PACKAGES,requestedTier)&&
   Number.isSafeInteger(boardValueCents)&&boardValueCents>=assessment.projectCents&&
   assessment.projectCents<=CONTRACTOR_PACKAGES[requestedTier].cap&&boardValueCents<=CONTRACTOR_PACKAGES[requestedTier].cap;
}
export function dotPolicyAcceptance(db,{kind,id,at}){
 if(kind==='estimate')return db.prepare("INSERT INTO dot_operational_acceptance(kind,record_id,policy_version,accepted_at) SELECT 'estimate',id,?,? FROM dot_contractor_estimates WHERE id=?").bind(DOT_POLICY_VERSION,at,id);
 return db.prepare('INSERT INTO dot_operational_acceptance(kind,record_id,policy_version,accepted_at) VALUES(?,?,?,?)').bind(kind,id,DOT_POLICY_VERSION,at);
}

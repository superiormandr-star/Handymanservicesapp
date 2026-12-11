// Preview only. No network calls, database writes, or authority to publish.
import { CONTRACTOR_PACKAGES } from '../public/dot-contractor-estimate.mjs';
import { recommendDotJobRoute } from './dot-operational-policy.mjs';

const formats=['standard','semi-complex','detailed-itemized'];
const tierFor=(amount,format)=>Object.entries(CONTRACTOR_PACKAGES)
 .find(([,p])=>amount<=p.cap&&formats.indexOf(p.type)>=formats.indexOf(format))?.[0];
const positive=n=>Number.isSafeInteger(n)&&n>0;
const hold=reason=>({decision:'hold',reason,boardKey:null});

export function previewSiteBRoutineRoute(record={}){
 const {industry,assessment,estimateFormat,lowerCents,upperCents}=record;
 if(industry!=='construction')return hold('out-of-scope');
 const base=recommendDotJobRoute({industry,assessment});
 if(base.division!=='site-b')return hold(base.division==='site-a'?'site-a-needs-separate-policy':'screening-not-ready');
 if(record.customerMembershipVerified!==true)return hold('verified-customer-membership-required');
 if(!Array.isArray(record.screeningFlags)||record.screeningFlags.length||
    record.scopeSupported!==true||record.measurementsSupported!==true||record.valuationSupported!==true)
   return hold('evidence-or-risk-review');
 if(!formats.includes(estimateFormat)||!positive(lowerCents)||!positive(upperCents)||
    lowerCents<assessment.laborCents||
    lowerCents>assessment.projectCents||upperCents<assessment.projectCents)
   return hold('complexity-or-price-uncertain');
 if([lowerCents,upperCents].some(projectCents=>recommendDotJobRoute({industry,assessment:{...assessment,projectCents}}).division!=='site-b'))
   return hold('price-range-spans-tracks');
 const min=tierFor(lowerCents,estimateFormat),max=tierFor(upperCents,estimateFormat);
 if(!min||min!==max)return hold('price-range-spans-boards-or-exceeds-limit');
 if(record.summaryPrivacyChecked!==true||record.customerVisibilityAuthorized!==true)
   return hold('publication-safety-review');
 return {decision:'would-route',reason:'one-exact-board',boardKey:min};
}

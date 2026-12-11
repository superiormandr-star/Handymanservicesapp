import {concreteDimensions,concreteRateCard,measureConcrete} from './dot-concrete-rules.mjs';
import {asphaltDimensions,asphaltRateCard,measureAsphalt} from './dot-asphalt-rules.mjs';
import {ITEMIZED_JOB_CODES,itemizedDimensions,itemizedRateCard,measureItemized} from './dot-itemized-job-rules.mjs';

const qty=result=>({
 ...(Number.isFinite(result.sqFt)?{squareFeet:result.sqFt}:{}),
 ...(Number.isFinite(result.yards??result.cubicYards)?{cubicYards:result.yards??result.cubicYards}:{}),
 ...(Number.isFinite(result.tons)?{shortTons:result.tons}:{}),
 ...(Number.isInteger(result.lineCount)?{lineCount:result.lineCount}:{})
});
export const managerConstructionCatalog=()=>ITEMIZED_JOB_CODES;
export function managerConstructionEstimate(env,data){
 const {kind,materialsSource}=data||{};
 let result;
 if(kind==='concrete')result=measureConcrete(concreteDimensions({...data,concreteSimpleSlab:true}),concreteRateCard(env),materialsSource);
 else if(kind==='asphalt')result=measureAsphalt(asphaltDimensions({...data,asphaltSimple:true}),asphaltRateCard(env),materialsSource);
 else if(Object.hasOwn(ITEMIZED_JOB_CODES,kind))result=measureItemized(itemizedDimensions({...data,itemizedKind:kind}),itemizedRateCard(env,kind),materialsSource);
 else return {error:'Choose concrete, asphalt, home remodel, or commercial building work.'};
 const quantities=qty(result);
 if(result.reason)return {kind,quantities,state:'needs-review',reason:result.reason};
 return {kind,quantities,state:'estimated',rateVersion:result.rateVersion,lowerCents:result.lowerCents,upperCents:result.upperCents};
}

// A deliberately narrow voice/chat shortcut. Ambiguous multi-section or quote
// prompts do not get a guessed quantity, scope, surface removal, density, or rate.
export function managerAsphaltQuantityReply(env,prompt){
 if(typeof prompt!=='string'||!/\b(?:asphalt|paving)\b/i.test(prompt)||
 !/\b(?:how much|how many|calculate|quantity|tons|yards|takeoff)\b/i.test(prompt)||
 /\b(?:price|cost|quote|estimate|multiple|sections|lanes|another|except|excluding)\b/i.test(prompt))return null;
 const sides=[...prompt.matchAll(/(\d+(?:\.\d{1,2})?)\s*(?:ft\.?|feet|foot)\s*(?:x|×|by)\s*(\d+(?:\.\d{1,2})?)\s*(?:ft\.?|feet|foot)/gi)];
 const depth=[...prompt.matchAll(/(\d+(?:\.\d{1,2})?)\s*[- ]?\s*(?:inches|inch|in\.)(?=\s|[.,!?]|$)/gi)];
 if(sides.length!==1||depth.length!==1)return null;
 const rate=asphaltRateCard(env);
 const amount=measureAsphalt(asphaltDimensions({asphaltSimple:true,asphaltLength:sides[0][1],
  asphaltWidth:sides[0][2],asphaltDepth:depth[0][1],asphaltRemoval:'no'}),rate,'customer');
 if(!Number.isFinite(amount.cubicYards))return null;
 return Number.isFinite(amount.tons)?
  'That’s '+amount.tons+' short tons of compacted asphalt before waste, using the approved mix density.':
  'That’s '+amount.sqFt+' square feet and '+amount.cubicYards+' cubic yards compacted. I need the approved mix density to convert that to tons.';
}

const money=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const words={one:'1',two:'2',three:'3',four:'4',five:'5',six:'6',seven:'7',eight:'8',nine:'9',ten:'10',eleven:'11',twelve:'12'};
const price=(s,r)=>{const m=s.match(r);if(!m)return null;const n=+m[1].replace(/,/g,'');return Number.isFinite(n)&&n>=0&&n<=50000?n:null;};
const ask=/\b(?:estimate|quote|budget|price|cost|how much (?:to|would))\b/i;
const labor=/\blabor\s*(?:at\s*)?\$([\d,]+(?:\.\d{1,2})?)\s*(?:\/|per\s+)(?:person[- ]hours?|hours?|hr)\b/i;
const material=/\bmaterials?\s*(?:at\s*)?\$([\d,]+(?:\.\d{1,2})?)\s*total\b/i;
const equip=/\bequipment\s*(?:at\s*)?\$([\d,]+(?:\.\d{1,2})?)\s*total\b/i;
function result(s,details,hrs,needs=''){
 const lines=[...details];
 if(hrs){
   const present=[],missing=[];
   for(const [name,regex,qty,suffix] of [['Labor',labor,hrs,'labor $/hr'],['Materials',material,1,'materials total'],['Equipment',equip,1,'equipment total (enter zero if none)']]){
     const p=price(s,regex);if(p===null)missing.push(suffix);else present.push([name,Math.round(p*qty*100)/100]);
   }
   if(present.length)lines.push((missing.length?'Partial':'Draft direct')+' subtotal: '+money.format(present.reduce((sum,[,cost])=>sum+cost,0))+' ('+present.map(([n,c])=>n+' '+money.format(c)).join(', ')+'). Excludes unlisted work, applicable tax, overhead and profit.');
   if(missing.length)lines.push('To price the remaining items: '+missing.join(', ')+'.');
 }
 if(needs)lines.push(needs);
 return {reply:lines.join('\n')};
}
export function routineEstimate(prompt){
 if(typeof prompt!=='string'||prompt.length>1500||!ask.test(prompt))return null;
 if(/\b(?:concrete slab|slab of concrete|suppliers?|public works|cost of (?:buying|renting))\b/i.test(prompt))return null;
 const s=prompt.toLowerCase().replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?=\s+(?:holes?|inches?|inch|person-hours?)\b)/g,w=>words[w]);
 const supplied=s.match(/\b(\d+(?:\.\d+)?)\s*person[- ]hours?\b/)?.[1];
 const hours=supplied&&+supplied>0&&+supplied<=80?+supplied:null;
 if(/\bkitchen sink\b/.test(s)&&!/\b(?:wall|drywall)\b/.test(s)){
   const complex=/\b(?:relocat\w*|move the drain|new supply lines|cut(?:ting)? (?:the )?(?:counter|stone)|stone cutting|shutoff.*(?:stuck|broken)|(?:old|existing) plumbing.*leak)\b/.test(s);
   const simple=/\b(?:straight swap|like.for.like|same opening|same size|same cutout|no changes)\b/.test(s);
   const lines=['Kitchen sink replacement | draft estimate','Scope: remove the old sink, install and seal the replacement, reconnect the existing water and drain, then test for leaks. Confirm whether faucet, strainer, disposal, supply lines and haul-away are included.'];
   if(complex)return result(s,[...lines,'This is not a straight swap. Price countertop work, piping changes or failed shutoffs separately after confirming the site.'],hours);
   if(!simple&&!hours)return result(s,[...lines,'For a straightforward same-opening swap with working shutoffs, use 2 to 4 person-hours as a planning range, not a quote.'],null,'Is it a same-opening swap, and are we reusing the faucet and disposal? Then I can tighten the labor and materials.');
   return result(s,[...lines,'Labor allowance: '+(hours??3)+' person-hours '+(hours?'as supplied.':'for the straight-swap draft, assuming working shutoffs and reusable connections.')+' Equipment: standard hand tools; no countertop cutting or specialty equipment included.'],hours??3);
 }
 if(/\b(?:wall|drywall|sheetrock)\b/.test(s)&&/\b(?:holes?|patch|repair)\b/.test(s)&&!/\bkitchen sink\b/.test(s)){
   const count=+(s.match(/\b(\d{1,3})\s+holes?\b/)?.[1]??0);
   const sizes=[...s.matchAll(/\b(\d+(?:\.\d+)?)\s*[- ]?\s*(?:inches|inch|in\b|")/g)].map(x=>+x[1]);
   const max=Math.max(0,...sizes);
   const lines=['Wall patching and finish | draft estimate','Scope: prep the openings, patch and finish, sand, then match texture or paint if included. Carry patch material, compound, tape, masking and cleanup. Paint matching or a full-wall repaint is separate unless requested.'];
   if(/\b(?:plaster|water damage|mold|asbestos|lead paint|wet wall|structural)\b/.test(s))return result(s,[...lines,'Inspect the substrate or damage first. Do not price this as routine drywall patching.'],hours);
   if(!hours&&(!count||!max||count>12||max>12))return result(s,lines,null,'How many holes, how large are the biggest ones, and is the finish smooth or textured? I’ll separate patch labor from paint and any return visit.');
   const allowance=hours??Math.round((1.5+count*(max<=4?0.35:0.75))*2)/2;
   return result(s,[...lines,'Planning labor: '+allowance+' person-hours '+(hours?'as supplied.':'for '+count+' holes up to '+max+' inches in sound drywall. Includes patch and sanding touch time, not elapsed drying time or a separate paint visit.' )+' Equipment: hand patch and sanding tools with dust protection.'],allowance);
 }
 return null;
}

// Preliminary planning only. Never write or publish a customer estimate.
const f=new Intl.NumberFormat('en-US',{maximumFractionDigits:2});
const money=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:2});
const nr=String.raw`(\d{1,7}(?:\.\d{1,4})?)`;
const feet=String.raw`(?:foot|feet|ft|')`, inch=String.raw`(?:inches|inch|in|")`;
const rectangle=new RegExp(nr+'\\s*'+feet+'(?:\\s+(?:long|wide))?\\s*(?:x|×|by)\\s*'+nr+'\\s*'+feet+'(?:\\s+(?:long|wide))?','i');
const thick=new RegExp(nr+'\\s*[- ]?'+inch+'(?=\\s|[.,!?]|$)','i');
const get=(s,re,max)=>{const value=s.match(re)?.[1];if(value===undefined)return null;const n=+value.replaceAll(',','');return Number.isFinite(n)&&n>=0&&n<=max?n:null;};
export function slabBudget(prompt){
 if(typeof prompt!=='string'||prompt.length>1200||!/\b(?:estimate|budget|price|cost|labor|equipment)\b/i.test(prompt)||!/\b(?:concrete|slab)\b/i.test(prompt))return null;
 const numbers={one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,twenty:20,thirty:30,forty:40,fifty:50,sixty:60,seventy:70,eighty:80,ninety:90};
 prompt=prompt.replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?=\s+(?:foot|feet|inches?|ft|in)\b)/gi,m=>numbers[m.toLowerCase()]);
 if (/(?:^|\s)-\d/.test(prompt)) return null;
 const geom=prompt.match(rectangle);
 if(!geom)return null;
 const rest=prompt.replace(geom[0],' ');
 if(rectangle.test(rest)||/\b(?:variable thickness|thickened edge|footings?|structural|suspended|columns?|radius|irregular|multiple slabs|deduct|notch)\b/i.test(rest))return {reply:'That scope needs a separate takeoff for edges, repairs or irregular areas. I won’t price it as one flat rectangular slab.'};
 const match=rest.match(thick);
 if(!match)return {reply:'How thick is the concrete slab, in inches? I can then give you a takeoff plus labor and equipment allowances.'};
 const other=rest.replace(match[0],' ');
 if(thick.test(other))return {reply:'I see more than one thickness. Which thickness and area belong to this slab?'};
 const L=+geom[1],W=+geom[2],T=+match[1], area=L*W;
 if(![L,W,T].every(n=>n>0)||T>24||area>50000)return {reply:'Confirm the dimensions and slab thickness. This draft tool is for one rectangular slab up to 50,000 square feet and 24 inches thick.'};
 const q=area*T/324;
 const waste=get(other,/(\d{1,3}(?:\.\d+)?)\s*%\s*(?:waste|extra|overage)\b/i,35);
 if (waste===null&&/\d+\s*%\s*(?:waste|extra|overage)\b/i.test(other))return {reply:'Enter a waste allowance from 0% to 35%.'};
 const order=Math.ceil(q*(1+(waste??5)/100)*4)/4;
 const concrete=get(other,/(?:ready[- ]mix|concrete)\s*(?:at\s*)?\$([\d,]+(?:\.\d{1,2})?)\s*(?:\/|per\s+)(?:cubic\s+yards?|cu\s*yd|yd³|yd3|yd|yard)\b/i,1000);
 const labor=get(other,/labor\s*(?:at\s*)?\$([\d,]+(?:\.\d{1,2})?)\s*(?:\/|per\s+)(?:person[- ]hours?|worker[- ]hours?|(?:hours?|hr)\s+per\s+(?:person|worker))\b/i,1000);
 const equip=get(other,/equipment\s*(?:at\s*)?\$([\d,]+(?:\.\d{1,2})?)\s*(?:total|allowance|lump sum)\b/i,50000);
 const hours=get(other,/(\d+(?:\.\d+)?)\s*person[- ]hours?\b/i,1000);
 const quick=area>=600&&area<=1600&&T>=3.5&&T<=5;
 const assumed=quick&&hours===null;
 const manHours=hours??(assumed?32:null);
 const lines=[
  f.format(area)+' sq ft · '+f.format(q)+' yd³ before waste · '+f.format(order)+' yd³ planning order ('+f.format(waste??5)+'% waste, rounded up to a quarter yard; confirm supplier increments).',
  hours!==null?'Labor: '+f.format(hours)+' person-hours as supplied.':assumed?'Labor: start with 4 people × 8 hours = 32 person-hours for placement and finishing only, assuming forms/base are ready, a basic finish, and good access. Add prep and a return trip for cuts or stripping as needed.':'Labor: set the crew and hours for prep, placement, finish and any return trip; no crew allowance assumed for this size or thickness.',
  'Equipment: screed, bull float, edger, finish tools and jointing. Add a plate compactor if base prep is in scope; a pump only if chute access won’t work. Include formwork, reinforcement, base, demo or haul-off only if needed.',
 ];
 const priced=[],missing=[];
 if(concrete!==null)priced.push(['Concrete',order*concrete]);else missing.push('delivered concrete $/yd³');
 if(labor!==null&&manHours!==null)priced.push(['Labor',manHours*labor]);else missing.push(manHours===null?'labor person-hours and loaded $/person-hour':'loaded labor $/person-hour');
 if(equip!==null)priced.push(['Equipment',equip]);else missing.push('equipment total, including pump only if needed');
 if(priced.length){const dollars=priced.reduce((n,[,v])=>n+Math.round(v*100),0)/100;
   lines.push(money.format(dollars)+' '+(missing.length?'partial subtotal':'draft direct subtotal')+' ('+priced.map(([label,v])=>label+' '+money.format(v)).join(', ')+'). Excludes unlisted work, tax, overhead and profit.');
 }
 if(missing.length)lines.push('To price the remaining lines, I need '+missing.join(', ')+'.');
 return {reply:lines.join('\n')};
}

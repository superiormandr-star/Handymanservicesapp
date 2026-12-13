export function buildEstimateDocument(prompt, reply) {
 const input=String(prompt??'').slice(0,4000);
 const answer=String(reply??'').slice(0,12000).replace(/[*`]/g,'');
 const n={one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,twenty:20,thirty:30,forty:40,fifty:50};
 const source=input.toLowerCase().replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty)(?=[ -]+(?:foot|feet|ft|inches?|inch|in\b|trucks?|miles?|man|person|workers?|crew))/g,s=>n[s]);
 const dim=/\b(\d+(?:\.\d+)?)\s*(?:ft|feet|foot)\s*(?:x|×|by)\s*(\d+(?:\.\d+)?)\s*(?:ft|feet|foot)\b/i.exec(source);
 const t=/\b(\d+(?:\.\d+)?)\s*[- ]?\s*(?:inches|inch|in)\b/.exec(source);
 if(!/\b(?:concrete|slab)\b/.test(source)||!dim||!t||!/\byd³|\byd3|cu yd|cubic yards/i.test(answer)||!/planning order|before waste/i.test(answer)){
   // Do not print raw speech-to-text in a client-facing scope.
   const match=answer.match(/^([^\n|]{3,75})\s*\|\s*draft estimate\b/i);
   const kind=match?.[1].trim()||(/kitchen sink/i.test(input)?'Kitchen sink replacement':/drywall|wall patch/i.test(input)?'Wall repair':'Project estimate');
   const line=answer.match(/^Scope:\s*(.+)$/im);
   return {title:kind,scope:line?.[1]??'',answer:line?answer.replace(line[0],'').replace(/^\s+|\s+$/g,''):answer};
 }
 const crew=+(source.match(/\b(\d+)\s*(?:[- ]?\s*(?:man|person|worker)(?:\s+crew)?|workers)\b/)?.[1]??0);
 const trucks=+(source.match(/\b(\d+)\s+trucks?\b/)?.[1]??0);
 const miles=+(source.match(/\b(\d+(?:\.\d+)?)\s*miles?\b/)?.[1]??0);
 const round=/round[ -]?trip|total miles|miles total/.test(source), one=/one[ -]?way|miles each way/.test(source);
 const prep=/\bprep(?:are|aration)?\b/.test(source), form=/\bform(?:s|ing|work)?\b/.test(source);
 const slab=`${dim[1]} x ${dim[2]} ft at ${t[1]} in. thick`;
 const qty=answer.match(/([\d,.]+)\s*(?:yd³|yd3|cu yd)\s*(?:planning order|to plan|to order)/i)?.[1];
 const net=answer.match(/([\d,.]+)\s*(?:yd³|yd3|cu yd)\s*before waste/i)?.[1];
 const cleanScope=(prep||form?'Provide '+[prep?'site preparation':null,form?'formwork':null,'concrete placement and finishing'].filter(Boolean).join(', ')+'. ':'Place and finish concrete. ')+`Rectangular slab: ${slab}; ${(+dim[1]*+dim[2]).toLocaleString('en-US')} sq ft.`;
 const priced=answer.split('\n').filter(x=>/subtotal/i.test(x)&&/\$\d/.test(x)).join('\n');
 const costs=(label)=>priced.match(new RegExp('\\b'+label+'\\s+(\\$[\\d,]+(?:\\.\\d{2})?)','i'))?.[1]||'Price pending';
 const rows=[
  'LINE ITEMS',
  '01  Site preparation and formwork | '+(prep||form?'Price pending':'Excluded unless agreed'),
  '    '+(prep||form?'As described in scope. Verify base, excavation and form requirements.':'Not included unless separately agreed.'),
  '02  Ready-mix concrete | '+costs('Concrete'),
  '    '+(qty?qty+' cu yd planning order'+(net?' ('+net+' cu yd net)':'')+'. Confirm mix, delivery and order increment.':(net?net+' cu yd before waste. Confirm order quantity.':'Confirm concrete order quantity.')),
  '03  Placement and finishing labor | '+costs('Labor'),
  '    '+(crew?crew+'-person crew specified. ':'')+'Confirm prep, pour, finishing and return-visit hours.',
  '04  Truck and travel | Price pending',
  '    '+(trucks?trucks+(trucks===1?' truck':' trucks')+' specified. ':'')+(miles?miles+' miles '+(round?'round trip.':one?'one way.':'reported; confirm one way or round trip.'):'Confirm travel distance.')+' Confirm trips and mileage rate.',
  '05  Tools and equipment | '+costs('Equipment'),
  '    Form and finish tools. Compactor if needed for base; pump only if access requires it.',
  '',
  'PRICING STATUS',
  priced?priced+' Truck/travel and any unpriced prep or formwork are not in this subtotal.':'Not yet priced. No final total. Confirm delivered mix, loaded labor, truck and equipment rates.',
  '',
  'ASSUMPTIONS AND EXCLUSIONS',
  'Confirm slab thickness is specified for the intended use and check site access.',
  'Base material, reinforcement, demolition, disposal, pump, taxes and permit costs are not included unless priced.',
 ];
 return {title:'Concrete slab installation',scope:cleanScope,answer:rows.join('\n')};
}

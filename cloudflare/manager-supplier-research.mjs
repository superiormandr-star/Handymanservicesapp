import {readResearchHtml} from './manager-research-fetch.mjs';

const gravel='https://www.gravelshop.com/california-44/san-bernardino-county-3044/92336-fontana/index.asp';
const rock='https://www.landscaperockdirect.com/materials/road-base/fontana';
const concrete='https://supreme-concrete.com/pages/price-list';
const readyMix=/\b(?:ready[ -]?mix|concrete prices?|concrete pricing|concrete per (?:cubic )?yard|(?:price|pricing|cost|cubic yards) (?:for|of|on|per) concrete|\d{4}\s*psi)\b/i;
const base=/\b(?:road base|aggregate base|class\s*(?:ii|2)\s*base|crusher run|base rock|roadbase)\b/i;
const specific=/\b(?:class\s*(?:ii|2)|class two)\b/i;
const otherLocation=/\b(?:in|near|for delivery to|delivered to|around)\s+(?!fontana\b|92336\b)(?:[A-Z][a-z]+|\d{5})\b/i;
const plain=s=>s.replace(/<[^>]*>/g,' ').replace(/&(?:nbsp|quot|amp|#39);/g,x=>({'&nbsp;':' ','&quot;':'"','&amp;':'&','&#39;':"'"}[x])).replace(/\s+/g,' ').trim();
const money=s=>{const n=Number(s.replaceAll(',',''));return n>0 && n<100000 ? '$'+n.toFixed(2) : '';};

export function matchesSupplierPricing(prompt) {
  return typeof prompt==='string' && /\b(?:compare|find|look up|check|search|show|what|how much|price|cost|pricing)\b/i.test(prompt) &&
    /\b(?:supplier(?:s| pricing)?|material prices?|ready[ -]?mix|concrete (?:price|prices|pricing|per (?:cubic )?yard)|road base|roadbase|aggregate|base rock|crusher run|asphalt (?:prices?|pricing|cost|plant)|(?:price|pricing|cost) (?:for|of|on) (?:asphalt|concrete|gravel|sand|drywall|lumber))\b/i.test(prompt);
}

function gravelProducts(html,query) {
  let rows=[];
  for (const [row] of html.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)) {
    const product=row.match(/<a\s+href="(\/p\/[a-z0-9-]+\.asp)"[^>]*>([^<]+)<\/a>/i);
    const value=plain(row).match(/\bfrom\s+\$\s*([\d,]+\.\d\d)\s+per\s+(ton|yd)\b/i);
    if (!product||!value||!money(value[1])) continue;
    const name=plain(product[2]);
    if (!/\b(?:crusher run|road base|aggregate base|base rock)\b/i.test(name)) continue;
    if (/crusher run/i.test(query) && !/crusher run/i.test(name)) continue;
    const price=money(value[1])+'/'+(value[2]==='yd'?'cu yd':'ton');
    rows.push({title:'Gravelshop: '+name,price,description:'From '+price+' · Fontana ZIP 92336. Delivery total and spec compliance not verified.',url:gravel});
  }
  return rows.slice(0,4);
}
function rockProduct(html) {
  // Price in the page's visible heading area only; do not treat examples or JSON as offers.
  const title=plain(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1]||'');
  if (!/road base/i.test(title)||!/fontana/i.test(title)) return [];
  const offer=plain(html.match(/<h1\b[^>]*>[\s\S]*?<\/h1>([\s\S]{0,3000}?)(?:<\/section>|<h2\b)/i)?.[1]||'');
  const value=offer.match(/\bFrom\s*\$\s*([\d,]+(?:\.\d\d)?)\s*\/\s*Yard\b/i);
  if(!value||!money(value[1])||!/Class\s*(?:II|2)\b/i.test(title+' '+offer)) return [];
  const price=money(value[1])+'/cu yd';
  return [{title:'Landscape Rock Direct: Class II road base',price,description:'From '+price+' · Fontana. Delivery quoted separately; confirm required gradation.',url:rock}];
}
async function concretePrices(query,transport,checked) {
  const source={title:'Supreme Concrete public price list',url:concrete};
  try {
    const html=await readResearchHtml(concrete,transport);
    if (!/Price per cubic yard/i.test(html)) throw new Error('Unit unavailable');
    const exact=[...query.matchAll(/\b(\d{1,2},?\d{3})\s*psi\b/gi)].map(m=>m[1].replace(',',''));
    const strengths=new Set(exact.length?exact:['3000','4000']);
    const sources=[];
    for (const [,name,amount] of html.matchAll(/class="pl-types-name">([^<]+)<\/span>\s*<span class="pl-types-price">\$([\d,]+\.\d{2})<\/span>/gi)) {
      const mix=plain(name), psi=mix.match(/^(\d{4}) PSI\b/i)?.[1];
      if (!strengths.has(psi)||!/\b50\/50 MIX\b/i.test(mix)||!money(amount)) continue;
      sources.push({title:'Supreme Concrete: '+mix,description:money(amount)+'/cu yd · posted mix price',url:concrete});
    }
    if (!sources.length) return {reply:'I couldn’t verify a listed ready-mix price for that specification. The supplier’s price sheet is linked below.',sources:[source]};
    return {reply:'Ready-mix concrete, checked '+checked+': '+sources.map(s=>s.title+' at '+s.description.split(' · ')[0]).join('; ')+
      '. These are posted mix prices, not a delivered Fontana quote. Confirm ZIP coverage, mix approval, volume, delivery and short-load charges.',sources};
  } catch {
    return {reply:'I couldn’t verify a current price from the ready-mix supplier. I won’t use an unverified number.',sources:[source]};
  }
}
export async function researchSupplierPrices(query,{transport=fetch,now=new Date()}={}) {
  const checked=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',dateStyle:'medium'}).format(now);
  if (readyMix.test(query) && !base.test(query)) return concretePrices(query,transport,checked);
  if (!base.test(query) || otherLocation.test(query) && !/\b(?:fontana|92336)\b/i.test(query) ||
      [...query.matchAll(/\b9\d{4}\b/g)].some(x=>x[0]!=='92336')) {
    return {reply:'Live supplier pricing is currently configured for Fontana road base and a Southern California ready-mix price sheet. I don’t have a verified live price source for that request.'};
  }
  const tasks=[];
  if (!specific.test(query)) tasks.push(readResearchHtml(gravel,transport).then(html=>gravelProducts(html,query)));
  if (!/crusher run/i.test(query)) tasks.push(readResearchHtml(rock,transport).then(rockProduct));
  const results=await Promise.allSettled(tasks);
  const sources=results.flatMap(x=>x.status==='fulfilled'?x.value:[]);
  if (!sources.length) return {reply:'I couldn’t verify a posted price on the configured Fontana supplier pages. I won’t use an unverified number.',sources:[{title:'Landscape Rock Direct · Fontana',url:rock},{title:'Gravelshop · Fontana ZIP 92336',url:gravel}]};
  const list=sources.map(x=>x.title+' from '+x.price).join('; ');
  return {reply:'Fontana posted prices, checked '+checked+': '+list+'. These are starting prices, not delivered quotes. Products and units can differ; confirm the spec, delivery and a supplier-specific density before comparing tons with cubic yards.'+
    (results.some(x=>x.status==='rejected')?' One supplier page couldn’t be verified.':''),sources:sources.map(({price,...s})=>s)};
}

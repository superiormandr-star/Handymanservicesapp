const index='https://epro.sbcounty.gov/bso/view/search/external/advancedSearchBid.xhtml?openBids=true';
const indexSource={title:'San Bernardino County ePro: Open Bids',url:index};
const construction=/\b(?:construction|sidewalks?|pav(?:e|ing|ement)|asphalt|roadway|concrete|roof(?:ing)?|flooring|repaint|painting|drywall|remodel\w*|(?:street|roadway|bridge|pavement) rehabilitation|irrigation|fencing|tenant improvements?|bridge|storm drain|ADA ramps?)\b/i;
const clean=s=>s.replace(/<[^>]*>/g,' ').replace(/&(amp|quot|lt|gt|apos|nbsp|#39);/g,(_,x)=>({amp:'&',quot:'"',lt:'<',gt:'>',apos:"'",nbsp:' ', '#39':"'"})[x]).replace(/\s+/g,' ').trim();
const pacific=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function pacificKey(now) {
  const p=Object.fromEntries(pacific.formatToParts(now).map(x=>[x.type,x.value]));
  return p.year+p.month+p.day+p.hour+p.minute;
}
export function extractOpenConstructionBids(html,now=new Date(),query='') {
  const cutoff=pacificKey(now), seen=new Set(), results=[];
  const specialties=[/\basphalt\b|\bpav(?:e|ing|ement)\b/i,/\bsidewalks?\b|\bADA ramps?\b/i,/\broof(?:ing)?\b/i,/\b(?:painting|repaint\w*)\b/i,/\b(?:remodel\w*|tenant improvements?)\b/i].filter(re=>re.test(query));
  for(const [row] of html.matchAll(/<tr\b[^>]*\bdata-ri="\d+"[^>]*>[\s\S]*?<\/tr>/gi)) {
    const id=row.match(/href="\/bso\/external\/bidDetail\.sda\?docId=([A-Z0-9-]{5,50})(?=&amp;|")/i)?.[1];
    const cells=[...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(m=>clean(m[1]));
    const [date,mo,day,year,hour,minute,period]=cells[7]?.match(/^(\d{2})\/(\d{2})\/(\d{4}) (\d{1,2}):(\d{2})(?::\d{2})? (AM|PM)$/)??[];
    if(!id||seen.has(id)||!date||cells[9]!=='Sent'||/(?:architectur|engineering|design services)/i.test(cells[2]||'')||!construction.test(cells[6]||'')||
        (specialties.length && !specialties.some(re=>re.test(cells[6]))))continue;
    const deadline=year+mo+day+String(Number(hour)%12+(period==='PM'?12:0)).padStart(2,'0')+minute;
    if(deadline<=cutoff)continue;
    seen.add(id);
    results.push({title:cells[6].slice(0,140),description:date+' Pacific · '+id, deadline,
      url:new URL('/bso/external/bidDetail.sda?docId='+id+'&external=true&parentUrl=close',index).href});
  }
  return results.sort((a,b)=>a.deadline.localeCompare(b.deadline)).slice(0,5).map(({deadline,...source})=>source);
}
export async function publicBids(query,{transport=fetch,now=new Date()}={}) {
  try {
    const response=await transport(index,{redirect:'error',signal:AbortSignal.timeout(8000)});
    if(!response.ok||!response.headers.get('content-type')?.startsWith('text/html'))throw new Error('invalid listing');
    const reader=response.body.getReader(), decoder=new TextDecoder();
    let length=0,html='';
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      length+=value.byteLength;
      if(length>1_500_000){await reader.cancel();throw new Error('listing too large');}
      html+=decoder.decode(value,{stream:true});
    }
    html+=decoder.decode();
    if(!html.includes('Bid Opening Date')||!html.includes('bidSearchResultsForm'))throw new Error('unrecognized listing');
    const bids=extractOpenConstructionBids(html,now,query);
    return bids.length ?
      {reply:'I found '+bids.length+' open construction '+(bids.length===1?'bid':'bids')+' on the first page of San Bernardino County ePro. Open the original postings to confirm eligibility and deadlines. I did not submit anything.',sources:bids} :
      {reply:'I didn’t find a matching open construction bid on the first page of San Bernardino County ePro. I did not check other sites.',sources:[indexSource]};
  }catch {
    return {reply:'I couldn’t read the San Bernardino County bid list right now.',sources:[indexSource]};
  }
}

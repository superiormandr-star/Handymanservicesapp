const verb = /\b(find|search|look|check|show|pull|any|what|got|bring|get|need|want|list|available|open|fresh|new|looking)\b/i;
const job = /\b(job leads?|project leads?|public works projects?|government projects?|public bids?|leads?|jobs?|handyman work|contract work|paving work|remodeling work|painting work|flooring work|work (?:for me|near me|around|in fontana|this week))\b/i;
const other = /\b(?:saved|my posted|already sent|customer complaints|hiring|employees?|hourly|full.time|part.time|employment|manager job|job board settings|supplier|material prices?|generate|design|flyer|logo|(?:save|add|record|email|send|contact|publish|post|edit|delete) (?:a |the |this |my |these )?(?:new )?(?:jobs?|leads?))\b/i;
export function leadIntent(prompt) {
  const t=prompt.trim();
  if (!verb.test(t) || (!job.test(t) && !/\b(?:nextdoor|find (?:some |me )?work)\b/i.test(t)) || other.test(t) ||
      /^(?:how|why|where) (?:do|can|does|should) (?:i|you|the manager)\b/i.test(t)) return null;
  if (/\b(public works (?:bids?|solicitations?)|county bids?)\b/i.test(t)) return null;
  if (/\bnextdoor\b/i.test(t)) return 'nextdoor';
  if (/\b(private|homeowner|residential|no (?:bids?|public works))\b/i.test(t)) return 'private';
  if (/\b(public works|government projects?|public bids?)\b/i.test(t)) return 'public';
  return 'private';
}
const formatter=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'});
const line=(v,n)=>typeof v==='string'?v.replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,n):'';
const trade=[['paving',/\b(?:pav(?:e|ing|ement)|asphalt|slurry|overlay|grind(?:ing)?)\b/i],['concrete',/\b(?:concrete|sidewalk|curb|gutter|flatwork)\b/i],['paint',/\bpaint(?:ing|er)?\b/i],['floor',/\bfloor(?:ing|s)?\b/i],['remodel',/\b(?:remodel\w*|renovation|kitchen|bathroom)\b/i],['handyman',/\b(?:handyman|small repairs?)\b/i]];
function checkedLead(lead, now) {
  if (!lead || !['private','public'].includes(lead.kind)) return null;
  const time=Date.parse(lead.expiresAt), date=line(lead.posted,10), title=line(lead.title,160), city=line(lead.city,85),
    phone=line(lead.phone,25), contact=line(lead.contact,110), scope=line(lead.scope,260), detail=line(lead.detail,170);
  if (!(time>now) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !title || !city || !contact || !/^\+?\d[\d\s().-]{8,22}\d$/.test(phone) || !scope) return null;
  if (/\bjesse\s+rodarte\b/i.test([contact,scope,title].join(' ')) || ['9092392590','3232209747','7144489958'].includes(phone.replace(/\D/g,'').slice(-10))) return null;
  let url;
  try { url=new URL(lead.url);if(url.protocol!=='https:'||url.username||url.password||url.port||url.pathname==='/'||url.href.length>600)return null; } catch{return null;}
  return {kind:lead.kind,title,city,phone,contact,scope,detail,date,url:url.href};
}
export async function ownerJobLeads(prompt,db,now=new Date()) {
  const intent=leadIntent(prompt);
  if (!intent) return null;
  const unavailable={reply:'I can’t read the local lead watch right now. I haven’t run a new search.'};
  let row, list;
  try{
    row=await db.prepare('SELECT checked_at, leads_json FROM owner_local_job_watch WHERE id = 1').first();
    if(!row)return unavailable;
    list=JSON.parse(row.leads_json);
    if(!Array.isArray(list))return unavailable;
  }catch{return unavailable;}
  const last=Date.parse(row.checked_at);
  if (!Number.isFinite(last)||last>+now||+now-last>36*3600*1000) return {reply:'The local lead watch hasn’t posted a recent check. I won’t pass stale leads off as fresh.'};
  const detected=trade.filter(([,re])=>re.test(prompt));
  const seen=new Set(), matches=[];
  for(const raw of list.slice(0,20)){
    const l=checkedLead(raw,+now);
    if(!l||(intent==='nextdoor'?l.kind!=='private'||!/(^|\.)nextdoor\.com$/.test(new URL(l.url).hostname):intent!==l.kind)||seen.has(l.url)||detected.length&&!detected.some(([,re])=>re.test(l.title+' '+l.scope)))continue;
    seen.add(l.url);matches.push(l);
  }
  const checked=formatter.format(last);
  if (!matches.length) return {reply:'No new '+(intent==='nextdoor'?'private jobs from Nextdoor':intent==='public'?'public projects':'private jobs')+' matched your filters in the local watch’s '+checked+' check. This is the latest completed check, not a live search.'};
  const summaries=matches.slice(0,6).map(l=>l.title+' in '+l.city+' ('+(l.kind==='public'?'public bid':'private project')+'). '+l.contact+': '+l.phone+'.');
  const sources=matches.slice(0,6).map(l=>({title:l.title+' · '+l.city,url:l.url,description:[l.kind==='public'?'Public bid':'Private project',l.scope,l.detail,'Posted '+l.date,l.contact+' '+l.phone].filter(Boolean).join(' · ')}));
  return {reply:'From the local lead watch’s '+checked+' check: '+summaries.join(' ')+' Open the original posting to confirm it’s still open. I haven’t contacted anyone.',sources};
}

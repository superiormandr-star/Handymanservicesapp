import { managerConstructionEstimate,managerConstructionCatalog,managerAsphaltQuantityReply } from './dot-manager-construction-tools.mjs';
import {matchesSupplierPricing,researchSupplierPrices} from './manager-supplier-research.mjs';
import { matchesPublicBidSearch } from '../public/manager-bid-intent.js';
import { publicBids } from './manager-public-bids.mjs';
import { conversation, ownerActionDraft } from './manager-chat.mjs';
import { reviewManagerPhoto } from './manager-photo.mjs';
import { publicRates } from './manager-public-rates.mjs';
import { chatAllowance, reserveChat, refundChat } from './manager-chat-allowance.mjs';
import { sessionAuthorized } from './opportunity.mjs';
import { analyzeBidPdf, estimatePdf } from './manager-documents.mjs';
import { calculateEstimate, cents, number, ownerEstimatePreview, quantity, text } from './manager-estimating.mjs';
import { dateOnly, leadFromMessage, restrictedContact, saveLead } from './manager-leads.mjs';

const options = {'cache-control':'private, no-store','x-content-type-options':'nosniff'};
const json = (value,status=200) => Response.json(value,{status,headers:options});
const error = (message,status=400) => json({error:message},status);
const idPattern = '[a-f0-9-]{36}';
const services = ['small-business','premium','public-works','enterprise-clerk'];
const bidServices = ['public-works','enterprise-clerk'];
const ownerId = 'spc2-owner';
const all = async (db,sql,...values) => (await db.prepare(sql).bind(...values).all()).results;
const row = (db,sql,...values) => db.prepare(sql).bind(...values).first();
const run = (db,sql,...values) => db.prepare(sql).bind(...values).run();
const now = () => new Date().toISOString();
const hex = buffer => Array.from(new Uint8Array(buffer), byte=>byte.toString(16).padStart(2,'0')).join('');
const hash = async value => hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)));

async function bytes(request, limit) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error('Request body required.');
  const chunks = [];
  let size = 0;
  for (;;) {
    const {value,done} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new Error('Request exceeds the permitted file or message size.');
    }
    chunks.push(value);
  }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk,offset);
    offset += chunk.length;
  }
  return result;
}

async function membership(request,db,path) {
  const id = path.match(new RegExp('^/members/('+idPattern+')/'))?.[1];
  const key = request.headers.get('x-membership-key') || '';
  if (!id || !/^[a-f0-9]{64}$/.test(key)) return null;
  const digest = await hash(key);
  const account = await row(db,`SELECT a.id,a.access_hash,a.status,a.payment_status,a.industry,a.tier,e.service,e.monthly_allowance,e.maximum_cents,e.winning_fee_bps
    FROM spc2_applications a LEFT JOIN spc2_manager_entitlements e ON e.account_id=a.id WHERE a.id=?`,id);
  if (!account || account.access_hash !== digest) return null;
  if (account.status !== 'active' || account.payment_status !== 'confirmed' || account.industry !== 'construction' || account.tier === 'essential') return {denied:true};
  if (account.service) return account;
  if (account.tier === 'professional') return {...account,service:'small-business',monthly_allowance:10,maximum_cents:0,winning_fee_bps:100};
  return {denied:true};
}

function feeForWinningBid(cents, category, rate) {
  return category === 'handyman' && cents <= 50000 ? 0 : Math.round(cents * rate / 10000);
}

async function listPrices(db) {
  return all(db,`SELECT m.*,p.id AS price_id,p.unit_cents,p.delivery_cents,p.minimum_order,p.availability,
    p.provenance,p.evidence,p.verified_on,p.expires_on,p.recorded_at
    FROM spc2_manager_materials m LEFT JOIN spc2_manager_prices p ON p.id=(
      SELECT id FROM spc2_manager_prices WHERE material_id=m.id ORDER BY recorded_at DESC,rowid DESC LIMIT 1
    ) ORDER BY m.name,m.supplier LIMIT 300`);
}

function withStaleness(price, today = now().slice(0,10)) {
  return {...price, displayStatus:price.provenance === 'verified' && price.expires_on < today ? 'historical' : price.provenance};
}

async function savePrice(db,input,id) {
  const name = text(input.name), specification = text(input.specification,1000), unit = text(input.unit,40);
  const supplier = text(input.supplier), location = text(input.location), source = text(input.source,1000);
  const evidence = text(input.evidence,1000);
  const provenance = input.provenance;
  const verifiedOn = text(input.verifiedOn,10), expiresOn = text(input.expiresOn,10);
  if (!['verified','estimated','historical','unavailable'].includes(provenance)) throw new Error('Choose a price status.');
  const today = now().slice(0,10);
  if ((verifiedOn && (!dateOnly(verifiedOn) || verifiedOn > today)) || (expiresOn && !dateOnly(expiresOn)) ||
      (verifiedOn && expiresOn && expiresOn < verifiedOn)) throw new Error('Enter valid verification and expiration dates.');
  if (provenance === 'verified' && (!verifiedOn || !expiresOn || !(source || evidence))) throw new Error('A verified price requires verification, expiration and a public URL or authorized quote reference.');
  if (source && !['https:','http:'].includes(URL.parse(source)?.protocol)) throw new Error('Enter a valid source URL.');
  if (!id && ![name,specification,unit,supplier,location].every(Boolean)) throw new Error('Enter the material specifications, unit, supplier and location.');
  if (id && !await row(db,'SELECT 1 FROM spc2_manager_materials WHERE id=?',id)) return error('Material not found.',404);
  const materialId = id || crypto.randomUUID();
  const at = now();
  const optional = (value,label,parse) => value == null || value === '' ? null : parse(value,label);
  const price = provenance === 'unavailable' ? null : cents(input.unitPrice,'unit price');
  const statement = db.prepare(`INSERT INTO spc2_manager_prices
    (id,material_id,unit_cents,delivery_cents,minimum_order,availability,provenance,evidence,verified_on,expires_on,recorded_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).bind(crypto.randomUUID(),materialId,price,optional(input.delivery,'delivery charge',cents),optional(input.minimumOrder,'minimum order',number),
      text(input.availability,200) || 'Unknown',provenance,evidence || source || null,verifiedOn || null,expiresOn || null,at);
  if (id) await statement.run();
  else await db.batch([db.prepare('INSERT INTO spc2_manager_materials VALUES (?,?,?,?,?,?,?,?)')
    .bind(materialId,name,specification,unit,supplier,location,source || null,at),statement]);
  return json({id:materialId},201);
}

async function estimateRoutes(request,db,path,account,data) {
  const get = request.method === 'GET';
  const post = request.method === 'POST';
  const match = path.match(new RegExp('^/estimates/('+idPattern+')(?:/(pdf|invoice|proposal|rating))?$'));
  if (path !== '/estimates' && !match) return null;
  const [ ,id,action] = match ?? [];
  const {id:accountId} = account;
  if (get && !id) {
    const records = await all(db,`SELECT e.* FROM spc2_manager_estimates e
      WHERE account_id=? AND (?='owner' OR service=?) AND revision=(SELECT MAX(h.revision) FROM spc2_manager_estimates h WHERE h.account_id=e.account_id AND h.id=e.id)
      ORDER BY created_at DESC LIMIT 100`,accountId,account.service,account.service);
    return json({estimates:records.map(publicEstimate)});
  }
  const estimates = id ? await all(db,`SELECT * FROM spc2_manager_estimates WHERE account_id=? AND id=? AND (?='owner' OR service=?) ORDER BY revision DESC LIMIT 50`,
    accountId,id,account.service,account.service) : [];
  if (id && !estimates.length) return error('Estimate not found.',404);
  if (id && get && !action) return json({estimates:estimates.map(publicEstimate)});
  const revisionInput = new URL(request.url).searchParams.get('revision');
  const target = revisionInput ? estimates.find(item=>String(item.revision) === revisionInput) : estimates[0];
  if (id && action && !target) return error('Estimate revision not found.',404);
  if (action === 'pdf' && get) return pdfResponse(target,'estimate');
  if (action === 'rating' && post) {
    if (data.projectCompleted !== true) return error('Confirm project completion before inviting the customer.');
    const access = hex(crypto.getRandomValues(new Uint8Array(32)));
    const at = now();
    const expires = new Date(Date.now()+30*86400000).toISOString();
    const updated = await run(db,`INSERT INTO spc2_manager_ratings
      (id,account_id,estimate_id,revision,access_hash,created_at,expires_at) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(account_id,estimate_id,revision) DO UPDATE SET access_hash=excluded.access_hash,expires_at=excluded.expires_at
      WHERE spc2_manager_ratings.submitted_at IS NULL`,crypto.randomUUID(),accountId,id,target.revision,await hash(access),at,expires);
    if (!updated.meta.changes) return error('The customer has already rated this revision.',409);
    return json({url:new URL('/manager-rating#'+access,request.url).href},201);
  }
  if (action && post && ['invoice','proposal'].includes(action)) {
    if (data.approvedForConversion !== true) return error('Confirm approval before creating this draft.');
    await run(db,`INSERT INTO spc2_manager_documents VALUES (?,?,?,?,?,?) ON CONFLICT(account_id,estimate_id,revision,kind) DO NOTHING`,
      accountId,crypto.randomUUID(),id,target.revision,action,now());
    return json({document:await row(db,'SELECT * FROM spc2_manager_documents WHERE account_id=? AND estimate_id=? AND revision=? AND kind=?',
      accountId,id,target.revision,action)},201);
  }
  if (action || !post) return error('Method not allowed.',405);
  const service = estimates[0]?.service ?? (account.service === 'owner' ? data.service : account.service);
  if (!services.includes(service)) return error('Choose an estimate service.');
  const record = calculateEstimate(data,service);
  if (account.service !== 'owner' && account.maximum_cents && record.totalCents > account.maximum_cents) return error('Estimate exceeds this membership’s project limit.',403);
  const current = estimates[0]?.revision ?? 0;
  if (current && data.revision !== current) return error('A newer revision exists. Reload before saving.',409);
  const newId = id ?? crypto.randomUUID();
  const at = now();
  const result = await run(db,`INSERT INTO spc2_manager_estimates (account_id,id,revision,service,record,created_at)
    SELECT ?,?,?,?,?,? WHERE (? > 0 AND ?=(SELECT MAX(revision) FROM spc2_manager_estimates WHERE account_id=? AND id=?))
      OR (?=0 AND (?=1 OR (SELECT COUNT(*) FROM spc2_manager_estimates WHERE account_id=? AND revision=1 AND created_at>=?) < ?))
    ON CONFLICT(account_id,id,revision) DO NOTHING`,
    accountId,newId,current+1,service,JSON.stringify(record),at,current,current,accountId,newId,
    current,Number(account.service === 'owner'),accountId,at.slice(0,7),account.monthly_allowance ?? 0);
  if (!result.meta.changes) return error(current ? 'A newer revision exists. Reload before saving.' : 'Monthly estimate allowance reached.',current ? 409 : 403);
  return json({estimate:{id:newId,revision:current+1,record}},201);
}

function publicEstimate({id,revision,service,record,created_at}) {
  return {id,revision,service,record:JSON.parse(record),created_at};
}

async function pdfResponse(estimate,kind) {
  return new Response(await estimatePdf(JSON.parse(estimate.record),estimate.revision,kind),{headers:{...options,
    'content-type':'application/pdf','content-disposition':`attachment; filename="proconnect-${kind}-${estimate.id}-r${estimate.revision}.pdf"`}});
}

const loadFields = ['complexity','activeBids','revisions','deadlines','engineerCorrespondence','supplierCoordination','administration'];
const loadWeights = [3,3,2,4,2,2,1];
const withinCapacity = `(
 (SELECT workload_limit FROM spc2_manager_capacity WHERE id=1)>=?+(SELECT COALESCE(SUM(weight),0) FROM spc2_manager_assignments WHERE status='active')
 AND (SELECT account_limit FROM spc2_manager_capacity WHERE id=1)>0
 AND (SELECT COUNT(DISTINCT account_id) FROM spc2_manager_assignments WHERE status='active')<=(SELECT account_limit FROM spc2_manager_capacity WHERE id=1)
 AND ((SELECT COUNT(DISTINCT account_id) FROM spc2_manager_assignments WHERE status='active')<(SELECT account_limit FROM spc2_manager_capacity WHERE id=1)
 OR EXISTS (SELECT 1 FROM spc2_manager_assignments WHERE account_id=? AND status='active'))
)`;

async function enterpriseRoutes(request,db,path,account,data) {
  const get = request.method === 'GET';
  const owner = account.service === 'owner';
  const work = path.match(new RegExp('^/assignments/('+idPattern+')$'));
  if (path === '/capacity' && owner) {
    if (get) return json({capacity:await row(db,'SELECT * FROM spc2_manager_capacity WHERE id=1')});
    const limit = number(data.accounts,'enterprise account cap',10);
    const points = number(data.workload,'workload cap',10000);
    if (!Number.isInteger(limit) || !Number.isInteger(points)) return error('Use whole numbers.');
    await run(db,'UPDATE spc2_manager_capacity SET account_limit=?,workload_limit=? WHERE id=1',limit,points);
    return json({saved:true});
  }
  if (path !== '/assignments' && !work) return null;
  if (!owner && account.service !== 'enterprise-clerk') return error('Enterprise clerk access required.',403);
  if (get && !work) return json({assignments:await all(db,`SELECT * FROM spc2_manager_assignments
    WHERE (?=1 OR account_id=?) ORDER BY CASE status WHEN 'waiting' THEN 0 WHEN 'active' THEN 1 ELSE 2 END, created_at LIMIT 100`,Number(owner),account.id)});
  if (get || request.method !== 'POST') return error('Method not allowed.',405);
  if (work) {
    if (!owner) return error('Owner access required.',403);
    const assignment = await row(db,'SELECT account_id,weight FROM spc2_manager_assignments WHERE id=?',work[1]);
    if (!assignment) return error('Assignment not found.',404);
    const sql = data.action === 'promote'
      ? `UPDATE spc2_manager_assignments SET status='active' WHERE id=? AND status='waiting' AND ${withinCapacity}
          AND EXISTS (SELECT 1 FROM spc2_applications a JOIN spc2_manager_entitlements e ON a.id=e.account_id
           WHERE a.id=spc2_manager_assignments.account_id AND a.status='active' AND a.payment_status='confirmed' AND e.service='enterprise-clerk')`
      : "UPDATE spc2_manager_assignments SET status='closed' WHERE id=? AND status<>'closed'";
    if (!['promote','close'].includes(data.action)) return error('Choose a valid assignment action.');
    const result = await run(db,sql,work[1],...(data.action === 'promote' ? [assignment.weight,assignment.account_id] : []));
    return result.meta.changes ? json({saved:true}) : error('Assignment is unavailable or capacity is full.',409);
  }
  if (owner) return error('An enterprise contractor account must request the assignment.',403);
  const title = text(data.title,160);
  if (!title) return error('Enter an assignment title.');
  const workload = Object.fromEntries(loadFields.map(field=>[field,number(data[field] ?? 0,field,100)]));
  if (!Object.values(workload).every(Number.isInteger)) return error('Enter whole workload values.');
  const weight = Math.max(1, Object.values(workload).reduce((sum,value,index)=>sum+value*loadWeights[index],0));
  const accountId = account.id, id = crypto.randomUUID();
  await run(db,`INSERT INTO spc2_manager_assignments VALUES (?,?,?,?,?,CASE WHEN ${withinCapacity} THEN 'active' ELSE 'waiting' END,?)`,
    accountId,id,title,JSON.stringify(workload),weight,weight,accountId,now());
  return json({assignment:await row(db,'SELECT * FROM spc2_manager_assignments WHERE account_id=? AND id=?',accountId,id)},201);
}

const officeKinds = ['appointment','task','quote','rfi','correspondence','deadline','addendum','bond','insurance','wage','worksheet'];
const officeStatus = ['open','in-review','completed'];

async function officeRoutes(request,db,route,account,data) {
  const match = route.match(new RegExp('^/tasks/('+idPattern+')$'));
  if (route !== '/tasks' && !match) return null;
  if (account.service !== 'owner' && !bidServices.includes(account.service)) return error('Public works or enterprise clerk access required.',403);
  if (request.method === 'GET' && !match) {
    const tasks = await all(db,`SELECT * FROM spc2_manager_tasks WHERE account_id=?
      ORDER BY status='completed',urgent DESC,due_at IS NULL,due_at,created_at DESC LIMIT 200`,account.id);
    return json({tasks});
  }
  if (request.method !== 'POST') return error('Method not allowed.',405);
  if (match) {
    if (!officeStatus.includes(data.status)) return error('Choose a task status.');
    const result = await run(db,'UPDATE spc2_manager_tasks SET status=? WHERE account_id=? AND id=?',data.status,account.id,match[1]);
    return result.meta.changes ? json({saved:true}) : error('Task not found.',404);
  }
  const kind = text(data.kind,30);
  const title = text(data.title,160);
  const details = text(data.details,5000);
  const due = text(data.dueAt,55);
  if (!officeKinds.includes(kind) || !title) return error('Enter a task title and type.');
  if ([title,details].some(restrictedContact)) return error('This contact is excluded from Manager follow-up.',403);
  if ((due && (!/T.*(?:Z|[+-][0-9]{2}:[0-9]{2})$/.test(due) || !Number.isFinite(Date.parse(due)))) ||
      (['appointment','deadline'].includes(kind) && !due)) return error('Provide a valid date, time and time zone.');
  const bid = text(data.bidId,36);
  if (bid && !await row(db,'SELECT id FROM spc2_manager_bids WHERE account_id=? AND id=?',account.id,bid)) return error('Bid not found.',404);
  const id = crypto.randomUUID();
  await run(db,`INSERT INTO spc2_manager_tasks (account_id,id,bid_id,kind,title,details,due_at,urgent,created_at)
    VALUES (?,?,?,?,?,?,?,?,?)`,account.id,id,bid || null,kind,title,details,due ? new Date(due).toISOString() : null,Number(data.urgent === true),now());
  return json({task:await row(db,'SELECT * FROM spc2_manager_tasks WHERE account_id=? AND id=?',account.id,id)},201);
}

export async function managerApi(request,env) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/manager/')) return null;
  const path = url.pathname.slice('/api/manager'.length);
  const get = request.method === 'GET';
  if (!get && request.method !== 'POST') return error('Method not allowed.',405);
  if (!get && request.headers.get('origin') !== url.origin) return error('Same-origin request required.',403);
  try {
    const db = env.DB;
    if (path === '/rating' && !get) {
      const data = JSON.parse(new TextDecoder().decode(await bytes(request,5000)));
      if (typeof data?.key !== 'string' || !/^[a-f0-9]{64}$/.test(data.key) ||
          !Number.isInteger(data.stars) || data.stars < 1 || data.stars > 5) return error('A valid rating link and score are required.');
      const at = now();
      const result = await run(db,`UPDATE spc2_manager_ratings SET stars=?,comment=?,submitted_at=?
        WHERE access_hash=? AND expires_at>=? AND submitted_at IS NULL`,
        data.stars,text(data.comment,2000),at,await hash(data.key),at);
      return result.meta.changes ? json({saved:true}) : error('The rating link has expired or has already been used.',404);
    }
    const memberPath = path.startsWith('/members/');
    const account = memberPath ? await membership(request,db,path) :
      await sessionAuthorized(request,env) ? {id:ownerId,service:'owner',winning_fee_bps:100} : null;
    if (!account) return error(memberPath ? 'Member access required.' : 'Owner sign-in required.',401);
    if (account.denied) return error('An active and eligible construction membership is required.',403);
    const route = memberPath ? path.slice(path.indexOf('/',9)) : path;
    if (env.DOT_SITE_A_BOARDS==='1'&&memberPath&&account.industry==='construction'&&['professional','elite'].includes(account.tier)&&
      !get&&route==='/estimates')return error('Submit Site A estimates on the matching Site A job board. Opening or drafting a job does not use an estimate.',409);
    if (route === '/session' && get) return json({service:account.service});
    if (route === '/construction-calculator') {
      if(memberPath||account.service!=='owner')return error('Owner access required.',403);
      if(get)return json({items:managerConstructionCatalog()});
      const input=JSON.parse(new TextDecoder().decode(await bytes(request,5000)));
      const result=managerConstructionEstimate(env,input);
      return result.error?error(result.error):json(result);
    }
    if (route === '/outlook-config' && get) {
      if (memberPath) return error('Owner access required.',403);
      const clientId=String(env.MANAGER_OUTLOOK_CLIENT_ID || '').trim();
      const primary='https://superior-proconnect-2.superiormandr.workers.dev';
      return json({available:url.origin===primary && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(clientId),clientId:url.origin===primary?clientId:''});
    }
    if (route === '/photo') {
      if (memberPath) return error('Owner access required.',403);
      if (get) return error('Method not allowed.',405);
      const photo = JSON.parse(new TextDecoder().decode(await bytes(request,1050000)));
      if (!photo || typeof photo !== 'object' || Array.isArray(photo)) return error('Choose a photo to review.');
      return await reviewManagerPhoto({ai:env.AI,db,accountId:account.id,data:photo});
    }

    if (route === '/chat-allowance' && get && memberPath) return json({chatAllowance:await chatAllowance(db,account.id)});
    const bidUpload = route === '/bids' && !get;
    const data = get || bidUpload ? {} : JSON.parse(new TextDecoder().decode(await bytes(request,100000)));
    if (!data || Array.isArray(data) || typeof data !== 'object') return error('Invalid request.');
    if (route === '/public-bids') {
      if (memberPath) return error('Owner access required.',403);
      if (get) return error('Method not allowed.',405);
      return json(await publicBids(typeof data.query==='string'?data.query.slice(0,350):''));
    }
    if (route === '/supplier-prices') {
      if (memberPath) return error('Owner access required.',403);
      if (get) return error('Method not allowed.',405);
      return json(await researchSupplierPrices(typeof data.query==='string'?data.query.slice(0,350):''));
    }
    if (route === '/public-rates') {
      if (memberPath) return error('Owner access required.',403);
      if (get) return error('Method not allowed.',405);
      return json(await publicRates(data.url));
    }
    if (route === '/estimate-preview') {
      if (memberPath) return error('Owner access required.',403);
      if (get) return error('Method not allowed.',405);
      return json({estimatePreview:ownerEstimatePreview(data)});
    }
    if (route === '/chat' || route === '/personal') {
      const mode = route === '/personal' ? 'personal' : 'business';
      if (mode === 'personal' && memberPath) return error('Owner access required.',403);
      if (!memberPath && mode === 'business' && !get && matchesPublicBidSearch(data.prompt)) {
        return json(await publicBids(data.prompt.slice(0,350)));
      }
      if (!memberPath && mode === 'business' && !get && matchesSupplierPricing(data.prompt)) {
        return json(await researchSupplierPrices(data.prompt.slice(0,350)));
      }
      const localQuantity=!memberPath&&mode==='business'&&!get&&managerAsphaltQuantityReply(env,data.prompt);
      if(localQuantity)return json({reply:localQuantity});
      const recurse = (destination,payload) => {
        const root = memberPath ? '/api/manager/members/'+account.id : '/api/manager';
        const destinationUrl = new URL(root+destination,url);
        const internalRequest = new Request(destinationUrl,{
          method:payload?'POST':'GET',headers:request.headers,body:payload?JSON.stringify(payload):undefined
        });
        return managerApi(internalRequest,env);
      };
      const tools = {
        quantity: payload=>recurse('/quantity',payload),
        estimate: payload=>recurse('/estimates',payload),
        estimates: ()=>recurse('/estimates')
      };
      if (!memberPath || bidServices.includes(account.service)) Object.assign(tools,{
        task:payload=>recurse('/tasks',payload),tasks:()=>recurse('/tasks'),bids:()=>recurse('/bids')
      });
      if (!memberPath) Object.assign(tools,{
        leads:payload=>payload.name?recurse('/leads',payload):recurse('/leads'),
        materials:()=>recurse('/materials'),
        estimate_preview:payload=>recurse('/estimate-preview',payload)
      });
      // Customer allowances are never loaded or counted on the authenticated owner routes.
      const reserve = memberPath && !get && text(data.prompt,4000) ? await reserveChat(db,account.id) : null;
      if (reserve?.exhausted) return error('Monthly AI message allowance reached. It resets on the first of the next month (UTC).',429);
      let reply;
      try {
        reply = await conversation({db,ai:env.AI,account,mode,request,data,tools:mode==='personal'?{}:tools});
        return reply;
      } finally {
        if (reserve?.month && !reply?.ok) await refundChat(db,account.id,reserve.month);
      }
    }
    const office = await officeRoutes(request,db,route,account,data);
    if (office) return office;
    if (route === '/bids' || route === '/fee') {
      if (memberPath && !bidServices.includes(account.service)) return error('Public works or commercial bid access required.',403);
      if (route === '/fee' && !get) return json({feeCents:feeForWinningBid(cents(data.award,'awarded contract value'),data.category,account.winning_fee_bps)});
      if (route === '/bids' && get) return json({bids:await all(db,'SELECT * FROM spc2_manager_bids WHERE account_id=? ORDER BY created_at DESC LIMIT 60',account.id)});
      if (bidUpload) {
        if (request.headers.get('content-type') !== 'application/pdf') return error('Upload a PDF bid document.',415);
        const report = await analyzeBidPdf(await bytes(request,5*1024*1024));
        const id = crypto.randomUUID(), title = text(url.searchParams.get('title'),160) || 'Bid document';
        await run(db,'INSERT INTO spc2_manager_bids VALUES (?,?,?,?,?)',account.id,id,title,JSON.stringify(report),now());
        return json({id,title,report},201);
      }
    }
    if (route === '/quantity' && !get) return json(quantity(data));
    const estimates = await estimateRoutes(request,db,route,account,data);
    if (estimates) return estimates;
    const enterprise = await enterpriseRoutes(request,db,route,account,data);
    if (enterprise) return enterprise;
    if (route === '/documents' && get) return json({documents:await all(db,`SELECT d.*,json_extract(e.record,'$.title') AS title FROM spc2_manager_documents d
      JOIN spc2_manager_estimates e ON e.account_id=d.account_id AND e.id=d.estimate_id AND e.revision=d.revision
      WHERE d.account_id=? AND (?='owner' OR e.service=?) ORDER BY d.created_at DESC LIMIT 100`,account.id,account.service,account.service)});
    const doc = route.match(new RegExp('^/documents/('+idPattern+')/pdf$'));
    if (doc && get) {
      const record = await row(db,`SELECT d.kind,e.id,e.record,e.revision FROM spc2_manager_documents d JOIN spc2_manager_estimates e
        ON d.account_id=e.account_id AND d.estimate_id=e.id AND d.revision=e.revision
        WHERE d.account_id=? AND d.id=? AND (?='owner' OR e.service=?)`,account.id,doc[1],account.service,account.service);
      return record ? pdfResponse(record,record.kind) : error('Document not found.',404);
    }
    if (memberPath) return error('Owner access required.',403);
    if (route === '/leads') {
      if (!get) return json(await saveLead(db,data),201);
      return json({leads:(await all(db,`SELECT id,business,name,contact,contact_verified,location,description,value_cents,source,discovered_at,status,follow_up,notes
        FROM spc2_manager_leads ORDER BY CASE status WHEN 'qualified' THEN 0 WHEN 'follow-up' THEN 1 WHEN 'new' THEN 2 ELSE 3 END,
        contact_verified DESC, contact IS NULL, discovered_at DESC LIMIT 300`)).filter(item=>![item.name,item.contact,item.notes].some(value=>restrictedContact(value || '')))});
    }
    const leadEdit = route.match(new RegExp('^/leads/('+idPattern+')$'));
    if (leadEdit && !get) {
      const next = text(data.status,20);
      const due = text(data.followUp,10);
      const notes = text(data.notes,2000);
      if (!['new','qualified','follow-up','closed','archived'].includes(next) || (due && !dateOnly(due))) return error('Enter a valid lead status and date.');
      const lead = await row(db,'SELECT name,contact FROM spc2_manager_leads WHERE id=?',leadEdit[1]);
      if (!lead) return error('Lead not found.',404);
      if ([lead.name,lead.contact || '',notes].some(restrictedContact)) return error('This contact is excluded from Manager follow-up.',403);
      await run(db,'UPDATE spc2_manager_leads SET status=?,follow_up=?,notes=? WHERE id=?',next,due || null,notes,leadEdit[1]);
      return json({saved:true});
    }
    if (route === '/command' && !get) {
      const prompt = text(data.prompt,4000);
      if (restrictedContact(prompt)) return error('This contact is excluded from Manager follow-up.',403);
      const lead = leadFromMessage(prompt);
      if (lead) return json(ownerActionDraft('lead',lead));
      return json({continueChat:true});
    }
    const material = route.match(new RegExp('^/materials/('+idPattern+')/prices$'));
    if (route === '/materials' || material) {
      if (!get) return await savePrice(db,data,material?.[1]);
      if (material) return json({prices:(await all(db,'SELECT * FROM spc2_manager_prices WHERE material_id=? ORDER BY recorded_at DESC,rowid DESC LIMIT 80',material[1])).map(item=>withStaleness(item))});
      return json({materials:(await listPrices(db)).map(item=>withStaleness(item))});
    }
    if (route === '/chat-allowance' && !get) {
      const accountId = text(data.accountId,36);
      if (!await row(db,"SELECT id FROM spc2_applications WHERE id=? AND industry='construction' AND tier<>'essential'",accountId)) return error('Eligible contractor account not found.',404);
      const amount = number(data.monthlyMessages,'monthly AI messages',Number.MAX_SAFE_INTEGER);
      if (!Number.isSafeInteger(amount)) return error('Enter a whole message allowance.');
      await run(db,`INSERT INTO spc2_manager_chat_allowances VALUES (?,?)
        ON CONFLICT(account_id) DO UPDATE SET monthly_messages=excluded.monthly_messages`,accountId,amount);
      return json({saved:true,chatAllowance:await chatAllowance(db,accountId)});
    }
    if (route === '/entitlements' && !get) {
      if (!services.includes(data.service)) return error('Choose a service entitlement.');
      if (!await row(db,"SELECT id FROM spc2_applications WHERE id=? AND industry='construction' AND tier<>'essential'",text(data.accountId,36))) return error('Eligible contractor account not found.',404);
      const allowance = number(data.allowance,'monthly allowance',10000);
      const winningBps = number(data.winningFee,'winning bid percentage',100) * 100;
      if (!(Number.isInteger(allowance) && Math.abs(winningBps - Math.round(winningBps)) < 1e-8)) return error('Enter a whole allowance and fee with up to two decimal places.');
      await run(db,`INSERT INTO spc2_manager_entitlements VALUES (?,?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET
        service=excluded.service,monthly_allowance=excluded.monthly_allowance,maximum_cents=excluded.maximum_cents,winning_fee_bps=excluded.winning_fee_bps`,
        data.accountId,data.service,allowance,cents(data.maximum,'maximum project value'),Math.round(winningBps));
      return json({saved:true});
    }
    return error('Manager route not found.',404);
  } catch (cause) {
    if (cause.message === 'Request exceeds the permitted file or message size.') return error('This file or message is too large to send at once. Send it in smaller sections.',413);
    if (cause instanceof SyntaxError) return error('Enter valid JSON.');
    if (/^(Enter|Use|Request|Choose|Each|Crew|The estimate|Provide|A verified|This contact|What are|Upload|Unable to extract|Review PDF|Workday)/.test(cause.message)) return error(cause.message);
    return error('Manager storage or document processing is unavailable.',503);
  }
}

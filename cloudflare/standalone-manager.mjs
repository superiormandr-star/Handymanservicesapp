// Private Business Manager entry point. The ProConnect Worker still owns all data and authentication.
const NETWORK = 'https://superior-proconnect-2.superiormandr.workers.dev';
const WORKER = 'superior-business-manager.superiormandr.workers.dev';
const noStore = {'cache-control':'private, no-store','x-robots-tag':'noindex, nofollow','x-content-type-options':'nosniff'};
const assets = new Set(['/manager-workspace.css','/manager-workspace.js','/manager-devices.js',
  '/manager-business-voice.js','/icons/manager-192.png','/icons/manager-512.png']);
const managerRoutes = /^\/api\/manager\/(?:session|chat|photo|documents(?:\/[a-f0-9-]{36}\/pdf)?|estimates(?:\/[a-f0-9-]{36}(?:\/(?:pdf|invoice|contract|rating))?)?|leads(?:\/[a-f0-9-]{36})?|materials(?:\/[a-f0-9-]{36}\/prices)?|quantity|bids|tasks(?:\/[a-f0-9-]{36})?|capacity|chat-allowance|entitlements|assignments(?:\/[a-f0-9-]{36})?)$/;
const opportunityRoutes = new Set(['/api/opportunity/session/login','/api/opportunity/session/logout','/api/opportunity/overview']);
const manifest = {id:'/',name:'Superior Business Manager',short_name:'Business Manager',start_url:'/',scope:'/',
  display:'standalone',theme_color:'#10243c',background_color:'#f0f3f7',
  icons:[{src:'/icons/manager-192.png',sizes:'192x192',type:'image/png'},{src:'/icons/manager-512.png',sizes:'512x512',type:'image/png'}],
  shortcuts:[{name:'Talk to Business Manager',short_name:'Talk to Manager',url:'/?view=talk',icons:[{src:'/icons/manager-192.png',sizes:'192x192',type:'image/png'}]}]};
const installHelp = '<details id="manager-install-instructions"><summary>Install on this phone</summary><p>In Chrome, open the ⋮ menu and choose Add to Home screen or Install app.</p></details>';
const standaloneScript = `
const tabs=document.querySelector('#tabs');
if(tabs){
 const hide=()=>{for(const button of tabs.querySelectorAll('button')) if(button.textContent.trim()==='Personal') button.hidden=true;};
 new MutationObserver(hide).observe(tabs,{childList:true,subtree:true}); hide();
}
`;
const respond = (error,status=404)=>Response.json({error},{status,headers:noStore});
const text = (body,contentType) => new Response(body,{headers:{...noStore,'content-type':contentType}});
const allowedMethods = new Set(['GET','HEAD','POST']);

function managerHome(html) {
  if (!html.includes('id="owner-login"') || !html.includes('/manager-workspace.js')) throw new Error('Manager entry point changed');
  return html.replace(/<title>[^<]*<\/title>/,'<title>Superior Business Manager | Private Workspace</title>')
    .replace('<strong>Superior ProConnect Network</strong><span>AI Business Manager</span>',
      '<strong>Superior Business Manager</strong><span>Private ProConnect workspace</span>')
    .replace('<a href="/">Network home</a>', '<a href="'+NETWORK+'/" rel="noopener noreferrer">ProConnect</a>')
    .replace('<details><summary>Contractor membership access','<details hidden><summary>Contractor membership access')
    .replace('id="manager-install" type="button">Install Manager</button>',
      'id="manager-install" type="button">Install Manager</button>'+installHelp)
    .replace('</body>','<script src="/standalone-manager.js" type="module"></script></body>');
}

export default {async fetch(request,env) {
  const url=new URL(request.url), path=url.pathname;
  if (url.protocol!=='https:' || url.hostname!==WORKER || url.port) return respond('Use the Business Manager app link.',421);
  if (!allowedMethods.has(request.method)) return respond('Method not allowed.',405);
  if (request.method==='POST' && request.headers.get('origin')!==url.origin) return respond('Use this workspace to send requests.',403);
  if (request.method==='GET' && path==='/robots.txt') return text('User-agent: *\nDisallow: /\n','text/plain; charset=utf-8');
  if (request.method==='GET' && path==='/manager.webmanifest') return text(JSON.stringify(manifest),'application/manifest+json');
  if (request.method==='GET' && path==='/standalone-manager.js') return text(standaloneScript,'application/javascript; charset=utf-8');
  if (request.method==='GET' && ['/opportunity','/manager-connect'].includes(path)) return Response.redirect(NETWORK+path+url.search,302);
  if (request.method==='GET' && ['/manager-workspace','/manager-workspace.html','/opportunity/manager','/opportunity/manager/'].includes(path)) return Response.redirect(url.origin+'/'+url.search,302);
  const home=path==='/' && ['GET','HEAD'].includes(request.method);
  const asset=assets.has(path) && ['GET','HEAD'].includes(request.method);
  const legacy=path==='/api/admin/business-manager' && request.method==='POST';
  if (!(home || asset || legacy || managerRoutes.test(path) || opportunityRoutes.has(path))) return respond('This page is not available in the private Business Manager.');
  if (!env.PROCONNECT) return respond('Business Manager connection unavailable.',503);
  if (legacy) {
    const size=Number(request.headers.get('content-length') || '0');
    if (!Number.isSafeInteger(size) || size>16384) return respond('Search request too large.',413);
    // Rebuild a small search-only body. Never forward a model-generated action.
    if (!request.headers.get('content-type')?.startsWith('application/json')) return respond('Use the Manager search form.',400);
    let value;
    try {
      const reader=request.body.getReader(), decoder=new TextDecoder();
      let raw='', received=0;
      for (;;) {
        const {value:chunk,done}=await reader.read();
        if (done) break;
        received+=chunk.byteLength;
        if (received>16384) { await reader.cancel(); return respond('Search request too large.',413); }
        raw+=decoder.decode(chunk,{stream:true});
      }
      value=JSON.parse(raw+decoder.decode());
    } catch { return respond('Invalid search request.',400); }
    if (value?.action!=='web-search' || typeof value.prompt!=='string' || value.prompt.length>4000) return respond('Only a public source lookup is available here.',403);
    const headers=new Headers(request.headers); headers.delete('content-length');
    request=new Request(url,{method:'POST',headers,body:JSON.stringify({action:'web-search',prompt:value.prompt})});
  }
  const upstream=home?new Request(new URL('/opportunity/manager',url),request):request;
  try {
    const response=await env.PROCONNECT.fetch(upstream);
    if (home && request.method==='GET' && response.ok && response.headers.get('content-type')?.includes('text/html')) {
      return text(managerHome(await response.text()),'text/html; charset=utf-8');
    }
    const headers=new Headers(response.headers);
    for (const [key,val] of Object.entries(noStore)) headers.set(key,val);
    return new Response(response.body,{status:response.status,headers});
  } catch { return respond('The ProConnect connection is temporarily unavailable.',502); }
}};

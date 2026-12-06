const send = (body,status=200) => Response.json(body,{
  status,headers:{'cache-control':'private, no-store','x-content-type-options':'nosniff'}
});

export function withBusinessManager(app,{source,authorized,pages,clientScript,pageAliases = {}}) {
  return {...app,async fetch(request,env,ctx) {
    const {pathname,origin} = new URL(request.url);
    if (pathname === '/business-manager.js' && ['GET','HEAD'].includes(request.method)) {
      return new Response(request.method === 'HEAD' ? null : clientScript,{
        headers:{'content-type':'text/javascript; charset=utf-8','x-content-type-options':'nosniff'}
      });
    }
    if (pathname === '/api/admin/business-manager') {
      if (!['GET','POST'].includes(request.method)) return send({error:'Method not allowed.'},405);
      if (request.method === 'POST' && (request.headers.get('origin') !== origin ||
          !request.headers.get('content-type')?.startsWith('application/json'))) {
        return send({error:'Use the owner console to submit requests.'},403);
      }
      if (!await authorized(request,env,ctx)) return send({error:'Owner access required.'},401);
      if (request.method === 'GET' && request.headers.get('x-manager-session') === 'check') {
        return new Response(null,{status:204,headers:{'cache-control':'private, no-store'}});
      }
      if (!env.BUSINESS_MANAGER || !env.MANAGER_PROXY_SECRET) return send({error:'Business Manager is awaiting its service binding.'},503);
      return env.BUSINESS_MANAGER.fetch(new Request('https://manager.internal/assistant',{
        method:request.method,body:request.body,duplex:'half',headers:{
          'content-type':'application/json','x-superior-app':source,'x-manager-proxy-secret':env.MANAGER_PROXY_SECRET
        }
      }));
    }
    const alias = Object.hasOwn(pageAliases,pathname) && request.method === 'GET' ? pageAliases[pathname] : null;
    const response = alias ? await env.ASSETS.fetch(new URL(alias,request.url)) : await app.fetch(request,env,ctx);
    if (request.method !== 'GET' || !pages.has(pathname) || !response.ok ||
        !response.headers.get('content-type')?.includes('text/html')) return response;
    return new HTMLRewriter().on('body',{element(body) {
      body.append('<script src="/business-manager.js" data-cookie="1" defer></script>',{html:true});
    }}).transform(response);
  }};
}

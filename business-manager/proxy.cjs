const { snapshot } = require('./snapshot.cjs');

async function businessManager(req, res, {send, body, db, surface}) {
  const endpoint = process.env.MANAGER_ENDPOINT;
  const secret = process.env.MANAGER_PROXY_SECRET;
  if (!endpoint || !secret) return send(res,503,{error:'Business Manager is awaiting its server connection.'});
  if (!['GET','POST'].includes(req.method)) return send(res,405,{error:'Method not allowed.'});
  try {
    const headers = {'x-superior-app':surface,'x-manager-proxy-secret':secret,'content-type':'application/json'};
    const payload = req.method === 'POST' ? await body(req) : undefined;
    if (payload && typeof payload === 'object') payload.snapshot = snapshot(db());
    const response = await fetch(new URL('/assistant',endpoint),{
      method:req.method, headers, body:payload === undefined ? undefined : JSON.stringify(payload),
      redirect:'error',signal:AbortSignal.timeout(55000)
    });
    return send(res,response.status,await response.json());
  } catch {
    return send(res,502,{error:'Business Manager could not reach its service or read ProConnect One.'});
  }
}
module.exports = { businessManager };

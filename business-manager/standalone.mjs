let cachedKeys;

function decode(encoded) {
  const base64 = encoded.replace(/-/g,'+').replace(/_/g,'/');
  return Uint8Array.from(atob(base64), character=>character.charCodeAt(0));
}

export async function accessOwner(request,env) {
  const team = env.MANAGER_ACCESS_TEAM;
  const audience = env.MANAGER_ACCESS_AUD;
  const owner = env.MANAGER_ACCESS_EMAIL?.toLowerCase();
  const token = request.headers.get('cf-access-jwt-assertion') ?? '';
  if (!audience || !owner || !/^[a-z0-9-]+$/.test(team ?? '') || token.length > 8192) return false;
  try {
    const issuer = 'https://'+team+'.cloudflareaccess.com';
    const [header,payload,signature,...rest] = token.split('.');
    if (!signature || rest.length) return false;
    const decoder = new TextDecoder();
    const meta = JSON.parse(decoder.decode(decode(header)));
    const claims = JSON.parse(decoder.decode(decode(payload)));
    const now = Date.now()/1000;
    if (meta.alg !== 'RS256' || claims.iss !== issuer || !Array.isArray(claims.aud) ||
        !claims.aud.includes(audience) || typeof claims.exp !== 'number' || claims.exp <= now ||
        (claims.nbf && claims.nbf > now) || claims.email?.toLowerCase() !== owner) return false;
    if (cachedKeys?.issuer !== issuer || cachedKeys.expires <= now || !cachedKeys.keys.some(k=>k.kid === meta.kid)) {
      const response = await fetch(issuer+'/cdn-cgi/access/certs',{signal:AbortSignal.timeout(5000),redirect:'error'});
      if (!response.ok) return false;
      const value = await response.json();
      if (!Array.isArray(value.keys)) return false;
      cachedKeys = {issuer,keys:value.keys,expires:now+300};
    }
    const jwk = cachedKeys.keys.find(key=>key.kid === meta.kid && key.kty === 'RSA');
    if (!jwk) return false;
    const key = await crypto.subtle.importKey('jwk',jwk,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,decode(signature),
      new TextEncoder().encode(header+'.'+payload));
  } catch { return false; }
}

const headers = {
  'cache-control':'private, no-store',
  'x-content-type-options':'nosniff',
  'referrer-policy':'no-referrer',
  'content-security-policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'"
};

export function standalonePage() {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#151821">
<title>Superior AI Business Manager</title><link rel="manifest" href="/owner/manifest.webmanifest">
<style>body{background:#151821;color:#f8fafc;font:1rem system-ui;margin:0}main{max-width:52rem;margin:auto;padding:1.2rem}h1{font-size:clamp(1.4rem,5vw,2rem);font-weight:650}p{color:#cbd5e1}a{color:#bfdbfe}</style></head>
<body><main><h1>Superior AI Business Manager</h1><p>Owner workspace</p></main>
<script src="/business-manager.js" data-cookie="1" defer></script></body></html>`,
    {headers:{...headers,'content-type':'text/html; charset=utf-8'}});
}

export function standaloneManifest() {
  return Response.json({
    id:'/owner',name:'Superior AI Business Manager',short_name:'Superior Manager',start_url:'/owner',
    scope:'/owner',display:'standalone',background_color:'#151821',theme_color:'#151821'
  },{headers:{...headers,'content-type':'application/manifest+json'}});
}

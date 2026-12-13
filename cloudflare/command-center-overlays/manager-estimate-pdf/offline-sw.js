const KEY='superior-estimate-offline-v1';
const files=['/estimate-offline/','/estimate-offline/pdf.mjs','/estimate-offline/worksheet.mjs'];
self.addEventListener('install',e=>e.waitUntil(caches.open(KEY).then(c=>c.addAll(files)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',e=>{
 const u=new URL(e.request.url);
 // Never cache, intercept, or read authentication, uploaded files, or the private Manager.
 if(e.request.method!=='GET'||u.origin!==self.location.origin||u.search||!files.includes(u.pathname))return;
 e.respondWith(caches.match(e.request,{cacheName:KEY}).then(r=>r||fetch(e.request)));
});

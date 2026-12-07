const marker = 'proconnect-manager-extension';
window.addEventListener('message', async event=>{
  if (event.source!==window || event.origin!==location.origin || window.top!==window) return;
  const request=event.data;
  if (request?.source!==marker || request.direction!=='request' ||
      typeof request.id!=='string' || !['status','open','draft'].includes(request.action)) return;
  let result;
  try { result=await chrome.runtime.sendMessage({action:request.action,url:request.url}); }
  catch { result={error:'Reload the Manager tab to reconnect to Chrome.'}; }
  window.postMessage({source:marker,direction:'response',id:request.id,result},location.origin);
});

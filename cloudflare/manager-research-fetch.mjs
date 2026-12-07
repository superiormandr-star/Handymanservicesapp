// Public, configured sources only. No cookies, credentials, query text or redirects.
export async function readResearchHtml(url, transport = fetch) {
  const response = await transport(url, {
    method:'GET', redirect:'error', signal:AbortSignal.timeout(15000),
    headers:{accept:'text/html'}
  });
  if (!response.ok || !/^text\/html\b/i.test(response.headers.get('content-type')||'') || !response.body) {
    await response.body?.cancel();
    throw new Error('Source did not return an HTML page');
  }
  const reader=response.body.getReader(), decoder=new TextDecoder();
  let size=0,html='';
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if(done) return html+decoder.decode();
      size+=value.byteLength;
      if(size>1_500_000) throw new Error('Source page is too large');
      html+=decoder.decode(value,{stream:true});
    }
  } finally {
    try { await reader.cancel(); } catch {}
  }
}

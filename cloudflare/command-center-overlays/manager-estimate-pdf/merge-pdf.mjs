import {readFileSync as read,writeFileSync as write} from 'node:fs';
const replace=(s,a,b)=>{if(s.split(a).length!==2)throw Error('Anchor changed: '+a);return s.replace(a,()=>b);};
const assets={
 '/estimate-offline/': ['text/html; charset=utf-8','offline-page.html'],
 '/estimate-offline/worksheet.mjs': ['text/javascript; charset=utf-8','worksheet.mjs'],
 '/estimate-offline/pdf.mjs':['text/javascript; charset=utf-8','estimate-pdf-core.mjs'],
 '/estimate-offline/sw.js':['text/javascript; charset=utf-8','offline-sw.js']
};
const out=Object.fromEntries(Object.entries(assets).map(([p,[type,file]])=>[p,[type,read(file,'utf8')]]));
write('owner-estimate-offline.mjs',`const assets=${JSON.stringify(out)};\nexport function offlineEstimateAsset(request){ const path=new URL(request.url).pathname;const asset=Object.hasOwn(assets,path)?assets[path]:null;if(!asset)return null;if(!['GET','HEAD'].includes(request.method))return new Response(null,{status:405});return new Response(request.method==='HEAD'?null:asset[1],{headers:{'content-type':asset[0],'cache-control':'no-cache','x-content-type-options':'nosniff','x-robots-tag':'noindex, nofollow','content-security-policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; worker-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"}});}\n`);
const ui=read('owner-ui-before.mjs','utf8');
const m=ui.match(/^export const controlsScript=([^\n]+);\n/);
let js="import {downloadEstimatePdf} from '/estimate-offline/pdf.mjs';\n"+JSON.parse(m[1]);
const hook="const reply=$('#manager-voice-reply'),links=$('#manager-voice-sources');";
js=replace(js,hook,`${hook}
const wantsEstimate=prompt=>/\\b(?:estimat\\w*|quote|pricing|cost|budget|how much (?:to|would))\\b/i.test(String(prompt??''));
const voicePdf=html('button','Download estimate PDF',reply.parentElement);voicePdf.type='button';voicePdf.hidden=true;
let voiceDraft=null;
voicePdf.onclick=()=>{if(voiceDraft)downloadEstimatePdf(voiceDraft);};
document.addEventListener('superior-manager-export-estimate',e=>{
  const d=e.detail;
  if(d&&typeof d.answer==='string'&&d.answer.trim()&&wantsEstimate(d.scope)){
    downloadEstimatePdf({scope:String(d.scope).slice(0,4000),answer:d.answer});
  }
});
const offlineLink=html('a','Set up offline estimating', reply.parentElement);
offlineLink.href='/estimate-offline/';offlineLink.target='_blank';offlineLink.rel='noopener noreferrer';
offlineLink.style.display='block';offlineLink.style.marginTop='0.65rem';
`);
js=replace(js,"  async send(prompt,options){\n    if(options.signal.aborted)return '';","  async send(prompt,options){\n    if(options.signal.aborted)return '';\n    voiceDraft=null;voicePdf.hidden=true;");
js=replace(js,"      reply.textContent=result.reply||'';","      reply.textContent=result.reply||'';\n      if(result.reply&&wantsEstimate(prompt)){voiceDraft={scope:prompt,answer:result.reply};voicePdf.hidden=false;}");
js=replace(js," form.addEventListener('submit',async event=>{\n   event.preventDefault();button.disabled=true;out.textContent='Calculating…';",` let pdfDraft=null, save;
 if(label==='estimate'){
   save=html('button','Download estimate PDF',form);save.type='button';save.hidden=true;
   save.onclick=()=>{if(pdfDraft)downloadEstimatePdf(pdfDraft);};
 }
 form.addEventListener('submit',async event=>{
   event.preventDefault();button.disabled=true;out.textContent='Calculating…';if(save)save.hidden=true;`);
js=replace(js,"    const r=await request(payload());\n    out.textContent=r.preview?.reply||'No '+label+' was returned.';",`    const info=payload();
    const r=await request(info);
    out.textContent=r.preview?.reply||'No '+label+' was returned.';
    if(save&&r.preview?.reply){
      const scope=info.estimate.trade;
      const lines=info.estimate.lines.map(item=>item.name+' | '+item.quantity+' '+item.unit+' @ $'+item.unitPrice+(item.waste?' | waste '+item.waste+'%':''));
      pdfDraft={scope,answer:lines.join('\\n')+'\\n\\n'+r.preview.reply};
      save.hidden=false;
    }`);
write('owner-ui-after.mjs',"export const controlsScript="+JSON.stringify(js)+";\n"+ui.slice(m[0].length));
let entry="import {offlineEstimateAsset} from './owner-estimate-offline.mjs';\n"+read('owner-entry-before.mjs','utf8');
entry=replace(entry,"  const {pathname}=new URL(request.url);","  const offline=offlineEstimateAsset(request);if(offline)return offline;\n  const {pathname}=new URL(request.url);");
const anchor="      node('p','Business Manager',item);\n      node('p',turn.reply,item);";
const addition=`      if (openOnMount && turn.reply && /\\b(?:estimat\\w*|quote|pricing|cost|budget|how much (?:to|would))\\b/i.test(turn.prompt||'')) {
        const save=node('button','Download estimate PDF',item);
        save.type='button';
        save.onclick=()=>document.dispatchEvent(new CustomEvent('superior-manager-export-estimate',{detail:{scope:turn.prompt,answer:turn.reply}}));
      }
`;
const panelAnchor='  return exact(script,"        if (response.status === 204)';
entry=replace(entry,panelAnchor,'  script=exact(script,'+JSON.stringify(anchor)+','+JSON.stringify(anchor+'\n'+addition)+');\n'+panelAnchor);
write('owner-entry-after.mjs',entry);

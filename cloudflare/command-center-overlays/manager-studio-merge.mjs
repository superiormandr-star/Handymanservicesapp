import {readFileSync as read,writeFileSync as write} from 'node:fs';
import {patchPhoto} from './handoff/patch-photo.mjs';
const source=read('owner-ui-source.mjs','utf8'), entry=read('owner-entry.mjs','utf8');
let combined=patchPhoto(source,entry);
const m=combined.ui.match(/^export const controlsScript=([^\n]+);\n/);
let js=JSON.parse(m[1]);const {insertions}=JSON.parse(read('handoff/design.json','utf8'));
const paste=(anchor,code)=>{if(js.split(anchor).length!==2)throw Error('Anchor changed: '+anchor);js=js.replace(anchor,()=>code+anchor);};
for(const {before,code} of insertions)paste(before,code);
paste("const voice=mountManagerVoice",`document.addEventListener('superior-manager-local-command', event=>{
  const d=event.detail;
  if(!d||d.promise||typeof d.prompt!=='string')return;
  const intent=designIntent(d.prompt);
  if(!intent)return;
  d.promise=Promise.resolve().then(()=>{
    links.replaceChildren();
    const message=showDesign(intent);
    reply.textContent=message;
    return message;
  });
});
`);
write('owner-ui-candidate.mjs',"export const controlsScript="+JSON.stringify(js)+";\n"+combined.ui.slice(m[0].length));
write('owner-entry-candidate.mjs',combined.entry);
write('studio-client.mjs',js);

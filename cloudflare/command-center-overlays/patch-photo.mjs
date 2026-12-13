import {readFileSync,writeFileSync} from 'node:fs';
const dir=process.argv[2]||'.';
const photo=readFileSync(new URL('./photo-editor.js',import.meta.url),'utf8');
const replace=(s,anchor,out)=>{if(s.split(anchor).length!==2)throw Error('Live source anchor not unique: '+anchor);return s.replace(anchor,()=>out);};
export function patchPhoto(ui,entry){
 const core=/^export const controlsScript=("(?:[^"\\]|\\.)*");/;
 const hit=core.exec(ui);if(!hit)throw Error('Cannot find serialized controlsScript');
 let decoded=JSON.parse(hit[1]);
 const init="const reply=$('#manager-voice-reply'),links=$('#manager-voice-sources');";
 decoded=replace(decoded,init,photo+'\n'+init+"\nconst ownerPhotoEditor=mountOwnerPhotoEditor($('#manager-voice'));");
 decoded=replace(decoded,"const voice=mountManagerVoice",`document.addEventListener('superior-manager-local-command',event=>{
  const detail=event.detail;
  if(!detail||detail.promise||typeof detail.prompt!=='string'||!ownerPhotoEditor.matches(detail.prompt))return;
  detail.promise=ownerPhotoEditor.handle(detail.prompt).then(text=>{
    reply.textContent=text;links.replaceChildren();return text;
  });
});
const voice=mountManagerVoice`);
 const send="const result=await request({action:'chat',prompt},options);";
 decoded=replace(decoded,send,`if(options.signal.aborted)return '';
    const editedPhoto=await ownerPhotoEditor.handle(prompt);
    if(editedPhoto!==null){
      if(!options.signal.aborted){reply.textContent=editedPhoto;links.replaceChildren();}
      return editedPhoto;
    }
    `+send);
 let newEntry=replace(entry,"worker-src 'self'; style-src","worker-src 'self'; img-src blob:; style-src");
 const panelAnchor="  let script=exact(source,";
 const line="    const data = {action,note:entry.value,prompt:entry.value,mailbox:mailbox.value};";
 const patchedPanel=`    if (action==='chat') {
      const local={prompt:entry.value,promise:null};
      document.dispatchEvent(new CustomEvent('superior-manager-local-command',{detail:local}));
      if(local.promise){
        try{status.textContent=await local.promise;entry.value='';}
        catch{status.textContent='This local tool could not complete the request.';}
        finally{submit.disabled=false;}return;
      }
    }
`+line;
 const panelStart=newEntry.indexOf('export function revisePanelJS(source) {');
 if(panelStart<0)throw Error('Cannot find panel rewrite');
 newEntry=newEntry.slice(0,panelStart)+replace(newEntry.slice(panelStart),panelAnchor,
   '  source=exact(source,'+JSON.stringify(line)+','+JSON.stringify(patchedPanel)+');\n'+panelAnchor);
 return {ui:'export const controlsScript='+JSON.stringify(decoded)+';'+ui.slice(hit[0].length),entry:newEntry};
}
if(process.env.APPLY_PHOTO==='1'){
 const u=dir+'/owner-ui-source.mjs', e=dir+'/owner-entry.mjs';
 const result=patchPhoto(readFileSync(u,'utf8'),readFileSync(e,'utf8'));
 writeFileSync(u,result.ui);writeFileSync(e,result.entry);
}

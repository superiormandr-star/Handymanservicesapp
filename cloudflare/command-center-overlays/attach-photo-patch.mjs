import {readFileSync as read,writeFileSync as write} from 'node:fs';
const replace=(s,a,b)=>{if(s.split(a).length!==2)throw Error('Anchor changed: '+a);return s.replace(a,()=>b);};
const old=read('owner-ui-candidate.mjs','utf8'), gr=old.match(/^export const controlsScript=([^\n]+);\n/);
let js=JSON.parse(gr[1]);
js=replace(js,'  host.after(panel);',`  const attachBar=make('div',null);attachBar.className='manager-tools';attachBar.style.marginBlock='0.75rem';
  const attachButton=make('button',attachBar,'Attach photo');attachButton.type='button';
  attachButton.style.minHeight='44px';
  attachButton.setAttribute('aria-controls',panel.id);
  make('span',attachBar,'  Edit on this device');
  const pick=()=>{panel.open=true;file.click();};
  attachButton.addEventListener('click',pick);
  document.addEventListener('superior-manager-pick-photo',pick);
  host.after(attachBar,panel);`);
js=replace(js,"else if(piece==='brighten'||piece==='darken')out.brightness=piece==='brighten'?'120':'80';",`else if(/^(?:brighten|make (?:it )?brighter|brighter)$/.test(piece))out.brightness='120';
      else if(/^(?:darken|make (?:it )?darker|darker)$/.test(piece))out.brightness='80';`);
write('owner-ui-attach.mjs',"export const controlsScript="+JSON.stringify(js)+";\n"+old.slice(gr[0].length));
let entry=read('owner-entry-candidate.mjs','utf8');
const panelAnchor='  return exact(script,"        if (response.status === 204)';
const shadowAnchor="  const submit = node('button','Submit',form);";
const shadowInsert=`  if (document.currentScript?.dataset.open === '1') {
    const attach = node('button','Attach photo',form);
    attach.type = 'button';
    attach.style.minHeight = '44px';
    attach.onclick = () => document.dispatchEvent(new Event('superior-manager-pick-photo'));
  }
`;
entry=replace(entry,panelAnchor,'  script=exact(script,'+JSON.stringify(shadowAnchor)+','+JSON.stringify(shadowInsert+shadowAnchor)+');\n'+panelAnchor);
write('owner-entry-attach.mjs',entry);

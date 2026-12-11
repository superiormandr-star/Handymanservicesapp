// Apply only to exact authorized release source snapshots; no upload or network actions.
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';

export const release=Object.freeze({
 manager:'26717e9d-f5bb-4cb2-bf36-0d2b308273d8',
 command:'ea3412e8-b1d6-4320-8a67-5ef29f82821e',
 managerSHA:'08f589f767a40f5072a42b166d09891ffc2b83422ad117a7adf457c0b54403ea',
 commandSHA:'3e937635821ab239c0935c1ac1a2b99cb3cc5d5320dc49517d5d1b3fdf6dabfb'
});
const digest=value=>createHash('sha256').update(value).digest('hex');
const exactly=(source,from,to)=>{
 if(source.split(from).length!==2)throw Error('Unexpected release anchor. Stop and rebase the patch.');
 return source.replace(from,()=>to);
};
export function patchManager(source){
 const anchor="      if (data.action === 'chat') return await chat(env, source, data);";
 return "import { managerProConnectAction } from './dot-manager-proconnect.mjs';\n"+exactly(source,anchor,
  "      const proconnect=await managerProConnectAction(env,source,data);\n      if(proconnect)return proconnect;\n"+anchor);
}
export function patchCommand(source){
 const anchor="return new Response(request.method==='HEAD'?null:shell,{headers:{...policy,'content-type':'text/html; charset=utf-8'}});";
 const asset="  if(read(request.method)&&modules[pathname]){";
 const addition="return new Response(request.method==='HEAD'?null:(['1','reports'].includes(env.DOT_MANAGER_OPS_UI)?shell.replace('</body>','<script src=\"/owner-manager-proconnect.js\" data-mode=\"'+(env.DOT_MANAGER_OPS_UI==='reports'?'reports':'full')+'\" defer></script></body>'):shell),{headers:{...policy,'content-type':'text/html; charset=utf-8'}});";
 let patched=exactly(source,anchor,addition);
 patched=exactly(patched,asset,`  if(read(request.method)&&pathname==='/owner-manager-proconnect.js'){
    if(!['1','reports'].includes(env.DOT_MANAGER_OPS_UI))return new Response(null,{status:404,headers:policy});
    if(!await personalSession(request,env,ctx))return new Response('Owner sign-in required.',{status:401,headers:policy});
    return new Response(request.method==='HEAD'?null:opsClient,{headers:{...policy,'content-type':'text/javascript; charset=utf-8'}});
  }
`+asset);
 return "import { opsClient } from './dot-owner-proconnect-ops.mjs';\n"+patched;
}
export async function stage(managerPath,commandPath,out){
 const [manager,command,helper,client]=await Promise.all([
  readFile(managerPath,'utf8'),readFile(commandPath,'utf8'),
  readFile(new URL('./dot-manager-proconnect.mjs',import.meta.url),'utf8'),
  readFile(new URL('./owner-proconnect-ops.client.js',import.meta.url),'utf8')
 ]);
 if(digest(manager)!==release.managerSHA||digest(command)!==release.commandSHA)throw Error('Snapshot SHA mismatch. Do not apply an older patch to a newer Worker.');
 const destManager=join(out,'private-manager'), destCommand=join(out,'command-center');
 await mkdir(destManager,{recursive:true});await mkdir(destCommand,{recursive:true});
 await writeFile(join(destManager,'worker.mjs'),patchManager(manager));
 await writeFile(join(destManager,'dot-manager-proconnect.mjs'),helper);
 await writeFile(join(destCommand,'owner-entry.mjs'),patchCommand(command));
 await writeFile(join(destCommand,'dot-owner-proconnect-ops.mjs'),'export const opsClient='+JSON.stringify(client)+';\n');
 return {destManager,destCommand};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv.length!==5)throw Error('Usage: node stage-overlays.mjs <private worker.mjs> <Command Center owner-entry.mjs> <output dir>');
 await stage(...process.argv.slice(2));
}

import fs from 'node:fs';
const f='owner-ui-after.mjs', src=fs.readFileSync(f,'utf8'), re=/^export const voiceScript=("(?:[^"\\]|\\.)*");/m;
const m=src.match(re);if(!m)throw Error('Voice export not found');
let v=JSON.parse(m[1]);
const a="const reply=typeof text==='string'?text.trim().slice(0,1800):'';";
const b=String.raw`const reply=typeof text==='string'?text
  .replace(/!\[([^\]]*)\]\([^\n)]*\)/g,'$1')
  .replace(/\[([^\]\n]+)\]\([^\n)]*\)/g,'$1')
  .replace(/https?:\/\/[^\s<>]+/gi,'')
  .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+)/gm,'')
  .replace(/(\d)\s*\*\s*(?=\d)/g,'$1 times ')
  .replace(/[*_\x60~]/g,'').replace(/\n{2,}/g,'. ').replace(/\s+/g,' ').trim().slice(0,1800):'';`;
if(v.split(a).length!==2)throw Error('Voice speech anchor changed');
v=v.replace(a,()=>b);
fs.writeFileSync(f,src.replace(re,()=> 'export const voiceScript='+JSON.stringify(v)+';'));
fs.writeFileSync('voice-clean-tested.mjs',v);

import { readFile, writeFile } from 'node:fs/promises';

const [source, input, output] = process.argv.slice(2);
const targets = {
  'command-center':{auth:'authorized',pages:['/owner','/owner/','/owner.html']},
  'proconnect-two':{auth:'sessionAuthorized',pages:['/opportunity','/opportunity/','/opportunity.html','/opportunity/manager'],aliases:{'/opportunity/manager':'/opportunity'}}
};
const target = targets[source];
if (!target || !input || !output) throw new Error('Supply a supported app, exported Worker module, and output path.');
const [bundle,client,adapter] = await Promise.all([
  readFile(input,'utf8'),
  readFile(new URL('../public/business-manager.js',import.meta.url),'utf8'),
  readFile(new URL('./host-adapter.mjs',import.meta.url),'utf8')
]);
const entry = /export\s*\{\s*worker_default as default\s*\};(?:\s*\/\/# sourceMappingURL=[^\n]*)?\s*$/;
if (!entry.test(bundle) || !bundle.includes('async function '+target.auth+'(')) {
  throw new Error('The existing Worker bundle signature changed. Review authorization and exports.');
}
const wrapper = adapter.replace('export function withBusinessManager','function withBusinessManager');
const options = '{source:'+JSON.stringify(source)+',authorized:'+target.auth+
  ',pages:new Set('+JSON.stringify(target.pages)+'),pageAliases:'+JSON.stringify(target.aliases ?? {})+
  ',clientScript:'+JSON.stringify(client)+'}';
await writeFile(output,bundle.replace(entry,'')+'\n'+wrapper+
  '\nexport default withBusinessManager(worker_default,'+options+');\n',{flag:'wx'});

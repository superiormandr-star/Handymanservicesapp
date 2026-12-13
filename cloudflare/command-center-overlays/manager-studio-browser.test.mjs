import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import VM from 'node:vm';
import assert from 'node:assert/strict';
import {controlsScript,voiceScript} from './candidate/owner-ui-source.mjs';
const require=createRequire('/workspace/shared/superior-manager-release/package.json');
const {chromium}=require('playwright'), chrome=require('@sparticuz/chromium').default;
const entry=readFileSync('candidate/owner-entry.mjs','utf8');
const shell=entry.match(/const shell = `([\s\S]*?)`;/)[1];
const css=entry.match(/css: `([\s\S]*?)`,/)[1];
const csp=entry.match(/'content-security-policy':"([^"]+)"/)[1];
const panelWorker=readFileSync('/workspace/shared/private-manager-verify-2026-12-10/entry.mjs','utf8');
const panelSource=JSON.parse(panelWorker.match(/PANEL_SCRIPT',\{value:("(?:[^"\\]|\\.)*")/)[1]);
const rewrite=VM.runInNewContext(entry.slice(entry.indexOf('const exact ='),entry.indexOf('async function personalSession')).replaceAll('export ','')+'\nrevisePanelJS;');
const typed=rewrite(readFileSync('/tmp/manager-panel-current.js','utf8').includes('const openOnMount =')?panelSource:readFileSync('/tmp/manager-panel-current.js','utf8'));
let networkCommands=0;
const fakeAuth=(req)=>req.headers.cookie==='fixture-owner=yes';
const server=createServer(async(req,res)=>{
  const path=new URL(req.url,'http://localhost').pathname;
  if(path==='/owner')return res.end('Fixtures only');
  if(!fakeAuth(req)){
    if(path==='/owner/manager')return res.writeHead(303,{location:'/owner'}).end();
    return res.writeHead(401).end();
  }
  if(path==='/owner/manager')return res.writeHead(200,{'Content-Type':'text/html','Content-Security-Policy':csp}).end(shell);
  if(path==='/owner-manager.css')return res.writeHead(200,{'Content-Type':'text/css'}).end(css);
  if(path==='/api/admin/business-manager'){
    if(req.method==='POST'){networkCommands++;res.setHeader('Content-Type','application/json');return res.end('{"messages":[],"reply":"ordinary chat"}');}
    if(req.headers['x-manager-session'])return res.writeHead(204).end();
    res.setHeader('Content-Type','application/json');return res.end('{"messages":[]}');
  }
  return res.writeHead(200,{'Content-Type':'text/javascript'}).end(({ '/owner-manager-ui.js':controlsScript, '/owner-manager-voice.js':voiceScript, '/business-manager.js':typed})[path]||'');
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:await chrome.executablePath(),args:chrome.args.filter(x=>x!=='--disable-web-security'),headless:true});
try {
 for(const w of [360,390,430]) {
  const ctx=await browser.newContext({viewport:{width:w,height:800},isMobile:true,hasTouch:true,acceptDownloads:true});
  const page=await ctx.newPage();
  await ctx.addInitScript(()=>{const orig=Element.prototype.attachShadow;Element.prototype.attachShadow=function(opts){const root=orig.call(this,opts);if(root.querySelector('textarea')||this.tagName==='DIV')window.fixtureShadow=root;return root;};});
  const command=async text=>page.evaluate(value=>{const r=window.fixtureShadow;r.querySelector('textarea').value=value;r.querySelector('form').requestSubmit();},text);
  await page.goto(origin+'/owner/manager');assert.match(page.url(),/\/owner$/);
  await ctx.addCookies([{name:'fixture-owner',value:'yes',url:origin}]);
  await page.goto(origin+'/owner/manager');
  const onPage=page.locator('#manager-photo-editor');
  await page.waitForFunction(()=>window.fixtureShadow?.querySelector('textarea')?.isConnected);
  await command('Edit my photo');
  await onPage.getByLabel('Choose photo').waitFor();
  assert.match(await page.locator('#manager-voice-reply').textContent(),/private photo editor/);
  await onPage.getByLabel('Choose photo').setInputFiles('fixture.png');
  await onPage.getByText(/Photo ready/).waitFor();
  await command('Crop my photo to 4:5 and rotate right and resize to 200 pixels and make it black and white');
  await onPage.getByRole('link',{name:'Download edited PNG'}).waitFor();
  const im=onPage.locator('img');
  await page.waitForFunction(()=>document.querySelector('#manager-photo-editor img')?.naturalWidth===200);
  assert.equal(await im.evaluate(e=>e.naturalHeight),250);
  const download=page.waitForEvent('download');
  await onPage.getByRole('link',{name:'Download edited PNG'}).click();
  const d=await download;
  assert.equal(d.suggestedFilename(),'superior-edited-photo.png');
  assert.equal((await d.failure()),null);
  const png=readFileSync(await d.path());assert.equal(png.readUInt32BE(16),200);assert.equal(png.readUInt32BE(20),250);
  await command('Remove the background from this photo');
  await page.waitForFunction(()=>document.querySelector('#manager-voice-reply').textContent.includes('didn’t change'));
  assert.equal(await im.evaluate(e=>e.naturalHeight),250);
  await onPage.getByRole('button',{name:'Clear photo'}).click();
  assert.equal(await im.isVisible(),false);
  for(const [commandText, extension] of [['Make me a logo for Superior Paving','svg'],['Make me a flyer for Grind and Overlay','png'],['Make me a character named Patch','svg']]){
    await command(commandText);
    const section=page.locator('#manager-design-output');
    await section.waitFor();
    const download=page.waitForEvent('download');
    await section.getByRole('button',{name: extension==='svg'?'Download editable SVG':'Download PNG'}).click();
    const doc=await download;
    assert.match(doc.suggestedFilename(),new RegExp('\\.'+extension+'$'));
    const bytes=readFileSync(await doc.path());
    assert.ok(bytes.length>400);
    if(extension==='svg')assert.match(bytes.toString(),/<svg/);
    else assert.equal(bytes.subarray(1,4).toString(),'PNG');
  }
  assert.equal(networkCommands,0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),w);
  await ctx.close();
  console.log(w+': existing typed chat opens private editor, edits real PNG, downloads exact 200×250, refuses unsupported, clears; no upload/chat network');
 }
}finally{await browser.close();server.close();}

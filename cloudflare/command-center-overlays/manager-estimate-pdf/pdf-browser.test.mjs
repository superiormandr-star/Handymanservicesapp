import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import VM from 'node:vm';
import {offlineEstimateAsset} from './owner-estimate-offline.mjs';
import {execFileSync} from 'node:child_process';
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
const typed=rewrite(panelSource);
let networkCommands=0;
const fakeAuth=(req)=>req.headers.cookie==='fixture-owner=yes';
const server=createServer(async(req,res)=>{
  const path=new URL(req.url,'http://localhost').pathname;
  if(path.startsWith('/estimate-offline/')){
    const asset=offlineEstimateAsset(new Request('http://localhost'+path,{method:req.method}));
    if(!asset)return res.writeHead(404).end();
    return res.writeHead(asset.status,Object.fromEntries(asset.headers)).end(Buffer.from(await asset.arrayBuffer()));
  }
  if(path==='/owner')return res.end('Fixtures only');
  if(!fakeAuth(req)){
    if(path==='/owner/manager')return res.writeHead(303,{location:'/owner'}).end();
    return res.writeHead(401).end();
  }
  if(path==='/owner/manager')return res.writeHead(200,{'Content-Type':'text/html','Content-Security-Policy':csp}).end(shell);
  if(path==='/owner-manager.css')return res.writeHead(200,{'Content-Type':'text/css'}).end(css);
  if(path==='/api/admin/business-manager'){
    if(req.method==='POST'){
      networkCommands++;let body='';for await(const bit of req)body+=bit;
      const data=JSON.parse(body);const answer='$497.50 draft direct subtotal. 4 person-hours; excludes prep.';
      res.setHeader('Content-Type','application/json');
      return res.end(JSON.stringify({reply:answer,messages:[{source:'command-center',prompt:data.prompt,reply:answer}]}));
    }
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
  await ctx.addInitScript(()=>{
    window.voiceDevices=[];
    Object.defineProperty(window,'SpeechRecognition',{value:class {
      constructor(){window.voiceDevices.push(this);}
      start(){this.onstart?.();}
      stop(){this.onend?.();}
      abort(){}
      words(value){this.onresult?.({results:[Object.assign([{transcript:value}],{isFinal:true})]});}
    }});
  });
  const command=async text=>page.evaluate(value=>{const r=window.fixtureShadow;r.querySelector('textarea').value=value;r.querySelector('form').requestSubmit();},text);
  await page.goto(origin+'/owner/manager');assert.match(page.url(),/\/owner$/);
  await ctx.addCookies([{name:'fixture-owner',value:'yes',url:origin}]);
  await page.goto(origin+'/owner/manager');
  const onPage=page.locator('#manager-photo-editor');
  await page.waitForFunction(()=>window.fixtureShadow?.querySelector('textarea')?.isConnected);
  const screenAttach=page.getByRole('button',{name:'Attach photo',exact:true});
  await screenAttach.waitFor();
  let chooser=page.waitForEvent('filechooser');
  await screenAttach.click();
  await (await chooser).setFiles('fixture.png');
  await onPage.getByLabel('Choose photo').waitFor();
  await onPage.getByRole('button',{name:'Clear photo'}).click();
  chooser=page.waitForEvent('filechooser');
  await page.evaluate(()=>[...window.fixtureShadow.querySelectorAll('button')].find(x=>x.textContent==='Attach photo').click());
  await (await chooser).setFiles('fixture.png');
  await onPage.getByText(/Photo ready/).waitFor();
  await command('Crop my photo to 4:5 and rotate right and resize to 200 pixels and make it brighter and make it black and white');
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
  await page.getByRole('button',{name:'Talk',exact:true}).click();
  await page.evaluate(()=>{window.voiceDevices.at(-1).words('Edit my photo');window.voiceDevices.at(-1).onend();});
  await page.waitForFunction(()=>window.voiceDevices.length===2);
  assert.equal(networkCommands,0);
  await page.evaluate(()=>window.voiceDevices.at(-1).words('and make it brighter'));
  await page.getByRole('button',{name:'Done & send',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#manager-voice-reply').textContent.includes('Choose a photo'));
  assert.equal(networkCommands,0);
  const stopVoice=page.getByRole('button',{name:'Stop',exact:true}); if(await stopVoice.isVisible())await stopVoice.click({timeout:1500}).catch(()=>{});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),w);
  await command('Estimate kitchen sink replacement');
  await page.waitForFunction(()=>[...window.fixtureShadow.querySelectorAll('button')].some(x=>x.textContent==='Download estimate PDF'));
  let event=page.waitForEvent('download');
  await page.evaluate(()=>[...window.fixtureShadow.querySelectorAll('button')].find(x=>x.textContent==='Download estimate PDF').click());
  let pdf=await event;
  assert.match(pdf.suggestedFilename(),/Estimate\.pdf$/);
  let contents=execFileSync('pdftotext',[await pdf.path(),'-'],{encoding:'utf8'});
  assert.match(contents,/Estimate kitchen sink replacement/);assert.match(contents,/497.50 draft direct subtotal/);
  const worksheet=await ctx.newPage();
  await worksheet.goto(origin+'/estimate-offline/');
  await worksheet.getByText(/Ready offline on this browser/).waitFor();
  await worksheet.waitForFunction(()=>!!navigator.serviceWorker.controller);
  await ctx.setOffline(true);
  await worksheet.reload();
  await worksheet.getByLabel('Job name or customer').fill('Offline wall patch');
  await worksheet.getByLabel('Unit price ($)').first().fill('55');
  event=worksheet.waitForEvent('download');
  await worksheet.getByRole('button',{name:'Download estimate PDF'}).click();
  pdf=await event;
  contents=execFileSync('pdftotext',[await pdf.path(),'-'],{encoding:'utf8'});
  assert.match(contents,/Offline wall patch/);assert.match(contents,/\$55\.00/);
  await ctx.setOffline(false);
  networkCommands=0;
  await ctx.close();
  console.log(w+': existing typed chat opens private editor, edits real PNG, downloads exact 200×250, refuses unsupported, clears; no upload/chat network');
 }
}finally{await browser.close();server.close();}

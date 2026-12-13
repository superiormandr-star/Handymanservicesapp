function mountOwnerPhotoEditor(host) {
  if (!host) return {handle: async () => null};
  const make=(tag,parent,label='')=>{
    const e=document.createElement(tag);e.textContent=label;parent?.append(e);return e;
  };
  const panel=make('details',null);panel.id='manager-photo-editor';panel.className='manager-tools';
  make('summary',panel,'Edit a photo (private, on this device)');
  make('p',panel,'Choose a JPG, PNG or WebP, up to 15 MB. Crop, rotate, resize, mirror, adjust brightness or contrast, and make it black and white. No file is uploaded. This tool does not redraw objects or replace backgrounds.');
  const grid=make('div',panel);grid.className='input-grid';
  function input(label, attrs) {
    const e=make('input',make('label',grid,label+' '));Object.assign(e,attrs);return e;
  }
  function select(label,values) {
    const e=make('select',make('label',grid,label+' '));
    for(const [value,title] of values) make('option',e,title).value=value;
    return e;
  }
  const file=input('Choose photo',{type:'file',accept:'image/jpeg,image/png,image/webp'});
  const crop=select('Center crop',[['','Original shape'],['1:1','Square'],['4:5','4:5 portrait'],['9:16','9:16 story'],['16:9','16:9 landscape'],['4:3','4:3 landscape'],['3:2','3:2 landscape']]);
  const rotation=select('Rotate',[['0','No rotation'],['90','90° right'],['180','180°'],['270','90° left']]);
  const width=input('Output width in pixels (optional)',{type:'number',min:1,max:4096,step:1});
  const brightness=input('Brightness %',{type:'number',min:10,max:250,step:1,value:100});
  const contrast=input('Contrast %',{type:'number',min:10,max:250,step:1,value:100});
  const mono=input('Black and white',{type:'checkbox'});
  const mirror=input('Mirror horizontally',{type:'checkbox'});
  for(const cb of [mono,mirror])cb.style.cssText="width:1.4em;min-height:1.4em";
  file.style.maxWidth="100%";
  const go=make('button',panel,'Apply edits');go.type='button';
  const clear=make('button',panel,'Clear photo');clear.type='button';
  const status=make('p',panel);status.setAttribute('role','status');
  const preview=make('img',panel);preview.hidden=true;preview.alt='Edited photo preview';
  preview.style.cssText='max-width:100%;height:auto;max-height:420px;object-fit:contain;';
  const download=make('a',panel,'Download edited PNG');download.hidden=true;download.download='superior-edited-photo.png';
  const canvas=document.createElement('canvas');
  let bitmap=null, output=null, generation=0;
  function discard(){
    if(output)URL.revokeObjectURL(output);
    output=null;preview.removeAttribute('src');preview.hidden=true;download.removeAttribute('href');download.hidden=true;
    canvas.width=canvas.height=1;
  }
  function reset(){
    generation++;discard();bitmap?.close();bitmap=null;
    file.value='';go.disabled=false;status.textContent='';
    crop.value='';rotation.value='0';width.value='';brightness.value=contrast.value='100';mono.checked=mirror.checked=false;
  }
  async function readFile(f) {
    if(f.size>15*1024*1024)throw Error('Choose an image no larger than 15 MB.');
    const b=new Uint8Array(await f.slice(0,16).arrayBuffer());
    const sig=String.fromCharCode(...b);
    if(!(b[0]===137&&sig.slice(1,4)==='PNG'||b[0]===255&&b[1]===216&&b[2]===255||sig.slice(0,4)==='RIFF'&&sig.slice(8,12)==='WEBP'))throw Error('Choose a JPG, PNG or WebP image.');
    const source=await createImageBitmap(f,{imageOrientation:'from-image'});
    if(source.width*source.height>50_000_000){source.close();throw Error('This photo is too large. Try a smaller copy.');}
    return source;
  }
  async function apply(){
    if(!bitmap)return 'Choose a photo first.';
    if(![width,brightness,contrast].every(e=>e.checkValidity()))return 'Use a width from 1 to 4096 and brightness and contrast from 10 to 250 percent.';
    const seq=++generation;
    go.disabled=true;
    try {
      const angle=Number(rotation.value);
      const quarter=angle===90||angle===270;
      let sw=bitmap.width, sh=bitmap.height;
      if(crop.value) {
        const [x,y]=crop.value.split(':').map(Number);
        const aspect=quarter?y/x:x/y;
        if(sw/sh>aspect)sw=Math.max(1,Math.round(sh*aspect));else sh=Math.max(1,Math.round(sw/aspect));
      }
      const bw=quarter?sh:sw,bh=quarter?sw:sh;
      const ratio=Math.min(width.value?Number(width.value)/bw:1,4096/bw,4096/bh);
      canvas.width=Math.max(1,Math.round(bw*ratio));
      canvas.height=Math.max(1,Math.round(bh*ratio));
      const w=canvas.width,h=canvas.height;
      const ctx=canvas.getContext('2d');
      if (!ctx || !('filter' in ctx)) throw Error('Try Chrome or a current version of Samsung Internet for on-device photo editing.');
      ctx.translate(w/2,h/2);if(mirror.checked)ctx.scale(-1,1);ctx.rotate(angle*Math.PI/180);
      ctx.filter='brightness('+Number(brightness.value)+'%) contrast('+Number(contrast.value)+'%) grayscale('+(mono.checked?100:0)+'%)';
      const dw=quarter?h:w, dh=quarter?w:h;
      ctx.drawImage(bitmap,Math.floor((bitmap.width-sw)/2),Math.floor((bitmap.height-sh)/2),sw,sh,-dw/2,-dh/2,dw,dh);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
      if(seq!==generation)return 'Photo editing was canceled.';
      if(!blob)throw Error('Could not render the photo. Try a smaller image.');
      if(output)URL.revokeObjectURL(output);
      output=URL.createObjectURL(blob);
      preview.src=output;preview.hidden=false;download.href=output;download.hidden=false;
      return 'Edited photo ready: '+w+' × '+h+' pixels. Download the PNG below.';
    }catch(error){return error.message||'Could not edit this photo.';}
    finally{if(seq===generation)go.disabled=false;}
  }
  file.addEventListener('change',async()=>{
    const f=file.files?.[0];
    const seq=++generation;discard();bitmap?.close();bitmap=null;
    go.disabled=true;
    status.textContent=f?'Opening photo on this device…':'Choose a photo first.';
    if(!f){go.disabled=false;return;}
    try{
      const next=await readFile(f);
      if(seq!==generation){next.close();return;}
      bitmap=next;
      status.textContent='Photo ready. Choose edits or tell the Manager what to change.';
    }catch(error){if(seq===generation)status.textContent=error.message||'Could not open this photo.';}
    finally{if(seq===generation)go.disabled=false;}
  });
  go.addEventListener('click',async()=>{status.textContent=await apply();});
  clear.addEventListener('click',reset);
  document.addEventListener('superior-owner-signout',reset);
  window.addEventListener('pagehide',reset);
  host.after(panel);

  function parse(text) {
    let phrase=text.toLowerCase().replace(/[.!?]+$/,'').trim();
    phrase=phrase.replace(/^(?:please\s+|can you\s+|could you\s+)*/,'');
    if(!/^(?:edit|customi[sz]e|crop|rotate|resize|brighten|darken|mirror|flip|make|turn|remove|replace|change|redraw|retouch|sharpen|blur|add)\b/.test(phrase))return null;
    const object=/\b(?:(?:this|my|the|attached|uploaded)\s+)?(?:photo|picture|image|it)\b/;
    if(!object.test(phrase)||/^make\s+(?:a|an|me)\b/.test(phrase))return null;
    phrase=phrase.replace(object,' ').replace(/^(?:edit|customi[sz]e)\s*(?:and\s+|to\s+)?/,'').trim();
    if(!phrase)return {};
    const out={};
    for(let piece of phrase.split(/\s*(?:,|\band\b|\bthen\b)\s*/).filter(Boolean)){
      piece=piece.replace(object,' ').trim().replace(/\s+/g,' ');
      let m;
      if(/^(?:make )?(?:it )?(?:a )?square$|^crop(?: to)?(?: a)? square$/.test(piece))out.crop='1:1';
      else if((m=/^crop(?: to)? (1:1|4:5|9:16|16:9|4:3|3:2)$/.exec(piece)))out.crop=m[1];
      else if(/^rotate (?:90(?: degrees?)? )?right$/.test(piece))out.rotation='90';
      else if(/^rotate (?:90(?: degrees?)? )?left$/.test(piece))out.rotation='270';
      else if(/^rotate 180(?: degrees?)?$/.test(piece))out.rotation='180';
      else if((m=/^resize(?: to)? (\d{1,4})(?:\s*(?:px|pixels?))?(?:\s+wide)?$/.exec(piece))&&+m[1]>=1&&+m[1]<=4096)out.width=m[1];
      else if(/^(?:make |turn )?(?:it )?(?:to )?(?:black and white|grayscale)$/.test(piece))out.mono=true;
      else if(/^(?:mirror|flip)(?: horizontally| horizontal)?$/.test(piece))out.mirror=true;
      else if((m=/^(brighten|darken)(?: by)? (\d{1,3})\s*%$/.exec(piece))){const v=100+(m[1]==='darken'?-1:1)*Number(m[2]);if(v<10||v>250)return {unsupported:true};out.brightness=String(v);}
      else if((m=/^(brightness|contrast)(?: to)? (\d{1,3})\s*%$/.exec(piece))&&+m[2]>=10&&+m[2]<=250)out[m[1]]=m[2];
      else if(piece==='brighten'||piece==='darken')out.brightness=piece==='brighten'?'120':'80';
      else return {unsupported:true};
    }
    return out;
  }
  return {matches:prompt=>parse(prompt.replace(/black\s+and\s+white/gi,'grayscale'))!==null,async handle(prompt){
    // Treat this common voice expression as one option, not two chained actions.
    const p=parse(prompt.replace(/black\s+and\s+white/gi,'grayscale'));
    if(p===null)return null;
    panel.open=true;
    if(p.unsupported)return 'That edit needs tools I don’t have here yet. I didn’t change the photo. This editor supports crop, rotate, resize, mirror, brightness, contrast, and black and white.';
    for(const [name,value] of Object.entries(p)){
      const controls={crop,rotation,width,mono,mirror,brightness,contrast};
      if(typeof value==='boolean')controls[name].checked=value;else controls[name].value=value;
    }
    if(!bitmap)return 'I opened the private photo editor. Choose a photo, then tap Apply edits. Your file stays on this device.';
    if(!Object.keys(p).length)return 'I opened the private photo editor. Tell me what to change or use the edit controls below.';
    return status.textContent=await apply();
  }};
}

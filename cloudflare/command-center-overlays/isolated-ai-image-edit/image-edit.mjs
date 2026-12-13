// Isolated prototype. Verifier defaults to deny; do not replace with a fixed env flag.
const MODEL='@cf/black-forest-labs/flux-2-klein-4b';
const LIMIT=900_000;
const headers={'cache-control':'private, no-store','x-content-type-options':'nosniff'};
const error=(status,detail)=>Response.json({error:detail},{status,headers});
const jpeg=b=>b.length>3&&b[0]===0xff&&b[1]===0xd8&&b[2]===0xff;
const png=b=>b.length>24&&[137,80,78,71,13,10,26,10].every((x,i)=>b[i]===x);
const dimensions=b=>{
 if(!png(b)||new TextDecoder().decode(b.slice(12,16))!=='IHDR')return null;
 const v=new DataView(b.buffer,b.byteOffset,b.byteLength);
 return [v.getUint32(16),v.getUint32(20)];
};
async function bounded(stream,limit){
 if(!stream)throw Error('No body');
 const r=stream.getReader();let total=0;const chunks=[];
 try{
   while(true){const {value,done}=await r.read();if(done)break;total+=value.length;if(total>limit){await r.cancel();throw Error('Too large');}chunks.push(value);}
 }finally{r.releaseLock();}
 const all=new Uint8Array(total);let offset=0;for(const c of chunks){all.set(c,offset);offset+=c.length;}return all;
}
export async function editPhoto(request,env,{isOwner=async()=>false,checkNoOverage=async()=>false}={}){
 const origin=new URL(request.url).origin;
 if(request.method!=='POST')return error(405,'Use POST.');
 if(request.headers.get('origin')!==origin||request.headers.get('sec-fetch-site')==='cross-site')return error(403,'Same-site request required.');
 if(!await isOwner(request))return error(401,'Sign in as owner.');
 if(!request.headers.get('content-type')?.startsWith('multipart/form-data;'))return error(415,'Select an image in the Manager.');
 // Billing verification must cover the exact account and provider call, and fail closed.
 let free=false;try{free=(await checkNoOverage())===true;}catch{}
 if(!free||!env.AI)return error(503,'AI edits are off until zero-overage processing is verified.');
 let data;try { data=await new Response(await bounded(request.body,LIMIT),{headers:{'content-type':request.headers.get('content-type')}}).formData(); }catch{return error(400,'Invalid or oversized edit request.');}
 if(data.get('consent')!=='process-one-photo'||data.getAll('image').length!==1)return error(400,'Approve processing this photo first.');
 const prompt=data.get('instruction'), image=data.get('image');
 if(typeof prompt!=='string'||!prompt.trim()||prompt.length>1200||!(image instanceof Blob)||image.type!=='image/png'||image.size===0)return error(400,'Choose a prepared image and describe the change.');
 const bytes=new Uint8Array(await image.arrayBuffer());
 const d=dimensions(bytes);
 if(!d||d.some(n=>n<32||n>512))return error(415,'Photo must be a PNG prepared at no more than 512 pixels on each side.');
 const form=new FormData();
 form.set('prompt','Edit the supplied photo. Preserve identity, pose and unchanged parts unless requested. Requested edit: '+prompt.trim());
 form.set('input_image_0',new Blob([bytes],{type:'image/png'}),'source.png');
 form.set('width','512');form.set('height','512');
 const payload=new Response(form);
 try{
   const result=await env.AI.run(MODEL,{multipart:{body:payload.body,contentType:payload.headers.get('content-type')}});
   if(typeof result?.image!=='string'||result.image.length>4_000_000)return error(502,'The image model did not return an edited photo.');
   const out=Uint8Array.from(atob(result.image),c=>c.charCodeAt(0));
   const type=png(out)?'image/png':jpeg(out)?'image/jpeg':null;
   if(!type)return error(502,'The image model returned an unsupported result.');
   return new Response(out,{headers:{...headers,'content-type':type}});
 }catch{return error(502,'The image model could not complete this edit. No result was saved.');}
}

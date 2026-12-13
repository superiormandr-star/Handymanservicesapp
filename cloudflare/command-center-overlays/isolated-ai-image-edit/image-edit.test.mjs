import {test} from 'node:test';
import assert from 'node:assert/strict';
import {editPhoto} from './image-edit.mjs';
const fixture=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAeAAAAFACAIAAADrqjgsAAAEi0lEQVR4nO3UMRGAMADAwIIRfKEdCXgoBhjYmjv+FWTKNs45/uS6j9UJAJ/sqwMAeGfQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEGXQAFEGDRBl0ABRBg0QZdAAUQYNEPUAtT4FwEPkuJ4AAAAASUVORK5CYII=",'base64');
const origin='https://manager.example';
const instruction='Put a Green Bay Packers jersey on the person in the photo.';
let calls=0;
const env={AI:{async run(model,{multipart:{body,contentType}}){
 calls++;assert.match(model,/flux-2-klein-4b$/);
 const form=await new Response(body,{headers:{'content-type':contentType}}).formData();
 assert.match(form.get('prompt'),/Green Bay Packers jersey/);
 assert.equal(form.get('width'),'512');
 assert.deepEqual(Buffer.from(await form.get('input_image_0').arrayBuffer()),fixture);
 return {image:fixture.toString('base64')};
}}};
function req(opts={}){
 const form=new FormData();form.set('instruction',opts.prompt??instruction);
 if(!opts.noConsent)form.set('consent','process-one-photo');
 form.set('image',new Blob([opts.image??fixture],{type:'image/png'}),'fixture.png');
 return new Request(origin+'/image/edit',{method:'POST',headers:{origin:opts.origin??origin},body:form});
}
const ok={isOwner:async()=>true,checkNoOverage:async()=>true};
test('Owner, same-site and confirmed no-overage checks fail closed before AI',async()=>{
 assert.equal((await editPhoto(req(),env)).status,401);
 assert.equal((await editPhoto(req({origin:'https://other.example'}),env,ok)).status,403);
 assert.equal((await editPhoto(req(),env,{...ok,checkNoOverage:async()=>false})).status,503);
 assert.equal((await editPhoto(req(),env,{...ok,checkNoOverage:async()=>{throw Error('billing API denied')}})).status,503);
 assert.equal(calls,0);
});
test('Reject missing consent, invalid input and oversized file, no provider calls',async()=>{
 assert.equal((await editPhoto(req({noConsent:true}),env,ok)).status,400);
 assert.equal((await editPhoto(req({image:'fake image'}),env,ok)).status,415);
 assert.equal((await editPhoto(req({image:new Uint8Array(900_100)}),env,ok)).status,400);
 assert.equal(calls,0);
});
test('Owner supplied a photo and a single prompt: provider response is returned as private image bytes',async()=>{
 const r=await editPhoto(req(),env,ok);assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'private, no-store');
 assert.equal(r.headers.get('content-type'),'image/png');
 assert.deepEqual(Buffer.from(await r.arrayBuffer()),fixture);
 assert.equal(calls,1);
});

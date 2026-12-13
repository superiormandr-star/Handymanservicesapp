import {createManagerVoiceController} from './voice-done.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
const wait=()=>new Promise(r=>setImmediate(r));
function rig(){
 const devices=[],sent=[],speech=[],timers=new Map();let seq=0,state,visible=true;
 class Recognition {
  constructor(){devices.push(this);}
  start(){this.onstart();}
  stop(){this.onend();}
  abort(){this.aborted=true;}
  words(s){this.onresult({results:[Object.assign([{transcript:s}],{isFinal:true})]});}
 }
 class Utterance{constructor(text){this.text=text;}}
 const c=createManagerVoiceController({Recognition,Utterance,synth:{speak(u){speech.push(u)},getVoices(){return []},cancel(){}},send:async s=>{sent.push(s);return 'Draft ready.';},state:s=>state=s,visible:()=>visible,timers:{later(f,ms){const id=++seq;timers.set(id,[f,ms]);return id},cancel:id=>timers.delete(id)}});
 return {c,devices,sent,speech,tick(ms){const x=[...timers].find(([,v])=>v[1]===ms);assert.ok(x,'timer '+ms);timers.delete(x[0]);x[1][0]();},state:()=>state,hide(){visible=false;c.hidden();}};
}
test('pausing mid-scope never sends, Done sends all segments once',async()=>{
 const r=rig();r.c.start();assert.equal(r.devices[0].continuous,true);
 r.devices[0].words('Slab forty by thirty');r.devices[0].onend();
 assert.deepEqual(r.sent,[]);assert.deepEqual(r.speech,[]);
 r.tick(350);r.devices[1].words('Four inches, with a pump');
 r.c.done();r.c.done();await wait();
 assert.deepEqual(r.sent,['Slab forty by thirty Four inches, with a pump']);assert.equal(r.speech.length,1);
});
test('silence preserves the captured scope, supports resume and explicit send',async()=>{
 const r=rig();r.c.start();r.devices[0].words('Concrete scope');r.devices[0].onend();
 for(let i=1;i<=3;i++){r.tick(350);r.devices[i].onend();}
 assert.equal(r.state().phase,'ready');assert.equal(r.sent.length,0);
 r.c.resume();r.devices.at(-1).words('Include base prep');r.c.done();await wait();
 assert.deepEqual(r.sent,['Concrete scope Include base prep']);
});
test('Stop and page hide discard draft without network',async()=>{
 const r=rig();r.c.start();r.devices[0].words('Do not send');
 r.c.stop();r.c.done();r.c.start();r.devices[1].words('Do not send this either');r.hide();r.c.done();await wait();
 assert.equal(r.sent.length,0);assert.equal(r.state().phase,'idle');
});
test('timeout lets owner send already captured words',async()=>{
 const r=rig();r.c.start();r.devices[0].words('Patio and sidewalk');r.tick(90000);
 assert.equal(r.state().phase,'ready');assert.equal(r.sent.length,0);
 r.c.done();await wait();assert.deepEqual(r.sent,['Patio and sidewalk']);
});

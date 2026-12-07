import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { chooseBusinessVoice, businessVoiceSettings } from '../public/manager-business-voice.js';

test('uses selected voice, hides foreign voices, preserves English default, and listens again after each reply', async()=>{
  const source=fs.readFileSync(new URL('../public/manager-workspace.js',import.meta.url),'utf8');
  const bind=source.slice(source.indexOf('function bindVoice('),source.indexOf('async function preparePhoto('));
  const natural={voiceURI:'natural',name:'English United States',lang:'en_US'};
  const australia={voiceURI:'au',name:'English Australia',lang:'en_AU'};
  const german={voiceURI:'german',name:'Deutsch',lang:'de-DE'};
  const spoken=[],buttons={},prefs=new Map(),options=[];
  let recognition,picker,starts=0;
  const utterance=class { constructor(text) {this.text=text;} };
  const c={
    window:{addEventListener(){},speechSynthesis:{
      getVoices:()=>[australia,german,natural],addEventListener(){},speak(line){spoken.push(line);},cancel(){}
    },SpeechRecognition:class {
      constructor(){recognition=this;}
      start(){starts++; this.onstart();}
      abort(){}
    }},
    document:{documentElement:{lang:'en-US'}},
    el:()=>({setAttribute(){}}),
    Option:class {constructor(_label,value){this.value=value;}},
    field:()=>picker={parentElement:{classList:{add(){}}},replaceChildren(...entries){options.splice(0,options.length,...entries);},add(entry){options.push(entry);}},
    button:(_p,label,fn)=>buttons[label]={fn,classList:{add(){}},setAttribute(){}},
    localStorage:{getItem:k=>prefs.get(k),setItem:(k,v)=>prefs.set(k,v)},
    SpeechSynthesisUtterance:utterance,chooseBusinessVoice,businessVoiceSettings,stopVoice:null,setTimeout,clearTimeout
  };
  vm.createContext(c);
  vm.runInContext(bind,c);
  c.bindVoice({}, {}, {}, async text=>'Answer: '+text);
  assert.equal(picker.value,'__auto__');
  buttons['Preview voice'].fn();
  assert.equal(spoken.at(-1).voice,natural);
  assert.ok(!options.some(v=>v.value==='german'));
  picker.value='natural'; picker.onchange();
  buttons['Preview voice'].fn();
  assert.equal(spoken.at(-1).voice,natural);
  assert.equal(spoken.at(-1).lang,'en-US');
  picker.value=''; picker.onchange();
  buttons['Talk'].fn();
  const event={results:[Object.assign([{transcript:'4 inches'}],{isFinal:true})]};
  recognition.onresult(event);
  await recognition.onend();
  assert.equal(spoken.at(-1).text,'Answer: 4 inches');
  assert.equal(spoken.at(-1).voice,undefined);
  spoken.at(-1).onend();
  assert.equal(starts,2);
  recognition.onresult(event);
  await recognition.onend();
  spoken.at(-1).onerror();
  assert.equal(starts,3);
  buttons['Talk'].fn();
  c.bindVoice({}, {}, {}, async text=>text, 'personal');
  assert.equal(picker.value,'__auto__');
  picker.value='au'; picker.onchange();
  assert.equal(prefs.get('spc2-personal-reply-voice-v2'),'au');
  assert.equal(prefs.get('spc2-manager-reply-voice-v4'),'');
  buttons['Preview voice'].fn();
  assert.equal(spoken.at(-1).voice,australia);
  assert.equal(spoken.at(-1).pitch,0.98);
  assert.equal(spoken.at(-1).rate,0.90);
  assert.match(spoken.at(-1).text,/day going/);
});

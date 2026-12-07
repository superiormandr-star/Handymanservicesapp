import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

test('uses selected voice, preserves device default, and listens again after each reply', async()=>{
  const source=fs.readFileSync(new URL('../public/manager-workspace.js',import.meta.url),'utf8');
  const bind=source.slice(source.indexOf('function bindVoice('),source.indexOf('function browserPanel('));
  const natural={voiceURI:'natural',name:'Jenny Neural',lang:'en-US'};
  const german={voiceURI:'german',name:'Deutsch',lang:'de-DE'};
  const spoken=[],buttons={},prefs=new Map();
  let recognition,picker,starts=0;
  const utterance=class { constructor(text) {this.text=text;} };
  const c={
    window:{addEventListener(){},speechSynthesis:{
      getVoices:()=>[natural,german],addEventListener(){},speak(line){spoken.push(line);},cancel(){}
    },SpeechRecognition:class {
      constructor(){recognition=this;}
      start(){starts++; this.onstart();}
      abort(){}
    }},
    document:{documentElement:{lang:'en-US'}},
    el:()=>({setAttribute(){}}),
    Option:class {constructor(_label,value){this.value=value;}},
    field:()=>picker={parentElement:{classList:{add(){}}},replaceChildren(){},add(){}},
    button:(_p,label,fn)=>buttons[label]={fn,classList:{add(){}},setAttribute(){}},
    localStorage:{getItem:k=>prefs.get(k),setItem:(k,v)=>prefs.set(k,v)},
    SpeechSynthesisUtterance:utterance,stopVoice:null,setTimeout,clearTimeout
  };
  vm.createContext(c);
  vm.runInContext(bind,c);
  c.bindVoice({}, {}, {}, async text=>'Answer: '+text);
  assert.equal(picker.value,'__auto__');
  buttons['Preview voice'].fn();
  assert.equal(spoken.at(-1).voice,natural);
  picker.value='german'; picker.onchange();
  buttons['Preview voice'].fn();
  assert.equal(spoken.at(-1).voice,german);
  assert.equal(spoken.at(-1).lang,'de-DE');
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
});

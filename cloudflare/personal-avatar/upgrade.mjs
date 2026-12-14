// Applies only to the three Personal AI modules. All replacements fail closed.
export function upgrade(parts,assets) {
const one=(s,a,b)=>{if(s.split(a).length!==2)throw Error('Unexpected source: '+a.slice(0,80));return s.replace(a,()=>b);};
const name='personal-scripts.mjs';
const source=parts[name];
function replaceLiteral(exportName, edit) {
 const prefix='export const '+exportName+'=';
 const line=source.split('\n').find(x=>x.startsWith(prefix));
 if(!line)throw Error('Missing '+exportName);
 return [line,prefix+JSON.stringify(edit(JSON.parse(line.slice(prefix.length).replace(/;\s*$/,''))))+';'];
}
const [oldChat,chat]=replaceLiteral('chatScript',s=>{
 let x=s;
 x=one(x,"const defaults={outfit:'glamour'","const defaults={outfit:'tailored'");
 x=one(x,"const custom=profile.outfit!=='glamour';","const custom=['evening','custom','standing','swim'].includes(profile.outfit);");
 x=one(x,"frame.dataset.pose=profile.outfit==='standing'&&image?'standing':'portrait';","frame.dataset.pose=['tailored','casual'].includes(profile.outfit)||(custom&&image)?'standing':'portrait';");
 x=one(x,"const url=image||'/owner/personal/avatar-glamour.webp';","const url=image||'/owner/personal/'+({tailored:'avatar-tailored.webp',casual:'avatar-casual.webp'}[profile.outfit]||'avatar-glamour.webp');");
 x=one(x,"['evening','custom','standing'].includes(slot)","['evening','custom','standing','swim'].includes(slot)");
 x=one(x,'function add(role,content) {',`let actionTimeout;
const studioStatus=document.querySelector('#personal-studio-status');
function perform(action){
 clearTimeout(actionTimeout);
 if(action==='still'){delete frame.dataset.action;studioStatus.textContent='Movement stopped.';return;}
 if(frame.hidden){studioStatus.textContent='Show the avatar before starting a move.';return;}
 if(profile.motion==='off'||matchMedia('(prefers-reduced-motion: reduce)').matches){
  studioStatus.textContent='Motion is turned off in your settings.';return;
 }
 delete frame.dataset.action;
 void frame.offsetWidth;
 frame.dataset.action=action;
 studioStatus.textContent={dance:'Dance sway',pose:'Pose',wave:'Greeting gesture'}[action];
 actionTimeout=setTimeout(()=>{delete frame.dataset.action;},action==='dance'?4400:1850);
}
function avatarCommand(prompt){
 const command=prompt.toLowerCase().trim().replace(/^please\\s+/,'').replace(/[.!?]+$/,'');
 const move=/^(?:can you |would you )?(?:(?:do a )?(dance|pose|wave)(?: for me)?|strike a pose|say hello with a wave|stop (?:moving|dancing))$/.exec(command);
 if(move){
  const kind=move[1]||(command.includes('pose')?'pose':command.includes('wave')?'wave':'still');
  perform(kind);
  return studioStatus.textContent.includes('turned off')||frame.hidden?studioStatus.textContent:{dance:'Here’s a little dance.',pose:'Here’s a pose.',wave:'Hello there.',still:'I’ll stay still.'}[kind];
 }
 const outfit=/^(?:switch(?: outfit)? to|wear|show me) (?:the )?(tailored(?: suit)?|casual(?: outfit)?|eveningwear|swimwear|custom(?: outfit)?)$/.exec(command);
 if(!outfit)return '';
 const slot=outfit[1].split(' ')[0];
 const key={eveningwear:'evening',swimwear:'swim'}[slot]||slot;
 const picker=document.querySelector('#personal-outfit');
 picker.value=key;picker.dispatchEvent(new Event('change'));
 return ['evening','swim','custom'].includes(key)&&!storedOutfit(key)?'Add a photo for that outfit in Avatar and personality first.':'I’ve switched outfits.';
}
for(const button of document.querySelectorAll('[data-personal-move]'))button.onclick=()=>perform(button.dataset.personalMove);
function add(role,content) {`);
 x=one(x,"if(active)throw Error('Wait for the current reply or tap Clear.');","if(active)throw Error('Wait for the current reply or tap Clear.');\n const local=avatarCommand(prompt);if(local){add('user',prompt);add('assistant',local);return local;}");
 x=one(x,"status.textContent='';\n send.disabled=false;","status.textContent='';\n clearTimeout(actionTimeout);delete frame.dataset.action;studioStatus.textContent='';\n send.disabled=false;");
 return x;
});
const [oldVoice,voice]=replaceLiteral('voiceScript',s=>{
 let x=s;
 x=one(x,".replace(/[*_`~]+/g,'')",String.raw`.replace(/\(([^()]*)\)/g,(_,inside)=> /^(?:softly|warmly|playfully|quietly|gently|laughs?|laughter|chuckles?|giggles?|sighs?|pauses?|smiles?|winks?|stage direction)(?:\b.*)?$/i.test(inside.trim())?' ':inside)
    .replace(/\[(?:laughs?|chuckles?|giggles?|pauses?|sighs?|smiles?|winks?)[^\]\n]*\]/gi,' ')
    .replace(/[()]/g,' ')`+".replace(/[*_`~]+/g,'')");
 x=one(x,"+ (voice.default?2:0);","+ (/\\bfemale\\b|Samantha|Zira|Aria|Jenny|Serena|Susan|Karen|Ava|Allison|Salli/i.test(name)?6:0)\n    + (voice.default?2:0);");
 x=one(x,"let phase='idle', active=false, destroyed=false, run=0, emptyTurns=0;","let phase='idle', active=false, destroyed=false, run=0, emptyTurns=0, pendingWords='', finishTurn=false;");
 x=one(x,"run++; active=false; emptyTurns=0;","run++; active=false; emptyTurns=0; pendingWords=''; finishTurn=false;");
 x=one(x,"recognition.continuous=false;","recognition.continuous=true;");
 x=one(x,"announce('listening');","announce('listening','Listening. Tap Done & send when you finish.');");
 x=one(x,"if (!words) {\n        if (++emptyTurns>2) { stop('No speech heard. Tap Mic to try again.'); return; }\n        announce('starting','No speech heard. Listening again…');\n        schedule(stamp,350);\n        return;\n      }\n      emptyTurns=0;","pendingWords=[pendingWords,words].filter(Boolean).join(' ').slice(0,4000);\n      if(!finishTurn){\n        if(!words && ++emptyTurns>2){announce('ready','Tap Resume to continue, or Done & send.');return;}\n        if(words)emptyTurns=0;\n        announce('starting','Your words are held. Resuming the microphone…');schedule(stamp,350);return;\n      }\n      if(!pendingWords){stop('No speech heard. Tap Mic to try again.');return;}\n      words=pendingWords;pendingWords='';finishTurn=false;emptyTurns=0;");
 // Share the same submission path for an active mic or a paused browser session.
 x=one(x,"pendingWords=[pendingWords,words].filter(Boolean).join(' ').slice(0,4000);","pendingWords=[pendingWords,words].filter(Boolean).join(' ').slice(0,4000);");
 const submitted=x.indexOf("      if(!pendingWords){stop('No speech heard.");
 const tail=x.indexOf("    };\n    announce('starting');",submitted);
 const block=x.slice(submitted,tail);
 if(submitted<0||tail<0)throw Error('Voice send shape changed');
 x=x.slice(0,submitted)+"      await submitHeld(stamp);\n"+x.slice(tail);
 x=one(x,'  function begin(stamp) {','  async function submitHeld(stamp){\n    clearTimer();if(!still(stamp)||waiting)return;\n'+block.replace("words=pendingWords","const words=pendingWords")+'  }\n  function begin(stamp) {');
 x=one(x,"stop,\n    interrupt()",`stop,
    done() {
      if (!active||destroyed||!['listening','starting','ready'].includes(phase))return;
      finishTurn=true;
      if(listening){try{listening.stop();}catch{stop('Voice could not finish. Try again.');}}
      else if(pendingWords){void submitHeld(run);}
      else stop('No speech heard. Tap Mic to try again.');
    },
    resume(){if(active&&phase==='ready'){emptyTurns=0;clearTimer();begin(run);}},
    interrupt()`);
 x=one(x,"let talk,cut,preview;","let talk,cut,preview,done,resume;");
 x=one(x,"preview.disabled=active || phase==='preview';","preview.disabled=active || phase==='preview';\n      done.hidden=!['ready','listening','starting'].includes(phase);\n      resume.hidden=phase!=='ready';");
 x=one(x,"cut.onclick=()=>controller.interrupt();","cut.onclick=()=>controller.interrupt();\n  done=element('button','Done & send',controls||actions);done.type='button';done.hidden=true;done.onclick=()=>controller.done();\n  resume=element('button','Resume',controls||actions);resume.type='button';resume.hidden=true;resume.onclick=()=>controller.resume();");
 x=one(x,"root.remove();talk.remove();cut.remove();status.remove();","root.remove();talk.remove();cut.remove();done.remove();resume.remove();status.remove();");
 // Animate only while the browser reports actual speech, with no simulated visemes.
 x=one(x,"announce(preview?'preview':'speaking');","utterance.onstart=()=>{if(talking===utterance&&run===stamp)announce(preview?'preview':'speaking');};");
 return x;
});
let script=one(one(source,oldChat,chat),oldVoice,voice);
script+='\nObject.assign(portraits,'+JSON.stringify(assets)+');\n';
parts[name]=script;
let route=parts['personal-routes.mjs'];
route=one(route,'<option value="glamour">Black lace &amp; jacket</option>','<option value="tailored">Tailored suit</option><option value="casual">Casual cardigan</option><option value="glamour">Classic portrait</option><option value="swim">Swimwear (your image)</option>');
route=one(route,'<p id="personal-greeting"></p>','<p id="personal-greeting"></p><div id="personal-studio" aria-label="Avatar actions"><button type="button" data-personal-move="dance">Dance</button><button type="button" data-personal-move="pose">Pose</button><button type="button" data-personal-move="wave">Greet</button><button type="button" data-personal-move="still">Still</button><span id="personal-studio-status" role="status"></span></div>');
route=one(route,'const css=`','const css=`'+`
#personal-studio{display:flex;justify-content:center;gap:.35rem;flex-wrap:wrap;margin:.2rem 0 .6rem}
#personal-studio-status:not(:empty){flex-basis:100%;text-align:center;font-size:.87rem}
#personal-portrait[data-pose=standing]{max-width:min(100%,16rem);}
#personal-portrait[data-motion]:not([data-motion=off])[data-action=dance] #personal-avatar{animation:studio-dance 1.1s ease-in-out 4;}
#personal-portrait[data-motion]:not([data-motion=off])[data-action=pose] #personal-avatar{animation:studio-pose 1.85s ease-in-out;}
#personal-portrait[data-motion]:not([data-motion=off])[data-action=wave] #personal-avatar{animation:studio-greet .9s ease-in-out 2;}
@keyframes studio-dance{0%,100%{transform:rotate(0)}25%{transform:translate(-1%,0) rotate(-2deg)}75%{transform:translate(1%,0) rotate(2deg)}}
@keyframes studio-pose{0%,100%{transform:rotate(0)}30%,75%{transform:translate(-.5%,0) rotate(-1deg) scale(1.02)}}
@keyframes studio-greet{0%,100%{transform:rotate(0)}50%{transform:rotate(1.4deg) translateY(-1%)}}
@media(prefers-reduced-motion:reduce){#personal-portrait[data-motion][data-action] #personal-avatar{animation:none!important}}
`);
parts['personal-routes.mjs']=route;
let core=parts['personal-core.mjs'];
core=one(core,'Business records and tools are unavailable.',"Respond to what was just said; vary sentence openings, cadence and warmth rather than reusing lines. Use punctuation for natural pauses; write light laughter as natural words only when genuinely fitting. Do not write stage directions, Markdown or bracketed cues. Keep all banter non-explicit. Business records and tools are unavailable.");
core=one(core,"Follow the owner’s lead for consensual adult-only fictional roleplay. Use adult language when invited. Do not depict real people, minors or nonconsensual scenarios. Do not open the conversation with graphic content or pretend to perform real actions.","Use confident, playful, non-explicit fictional banter. Do not pretend to perform real actions.");
parts['personal-core.mjs']=core;
return parts;
}

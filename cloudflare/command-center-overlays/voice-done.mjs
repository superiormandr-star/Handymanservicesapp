// Private Manager browser voice. No server credentials, audio storage, or auto-start.

export function createManagerVoiceController({
  Recognition, Utterance, synth, send, state=()=>{}, visible=()=>true, locale='en-US',
  timers={later:(fn,ms)=>setTimeout(fn,ms),cancel:id=>clearTimeout(id)},
}) {
  if (!Recognition || !Utterance || !synth || typeof send!=='function') return null;
  let phase='idle', active=false, destroyed=false, run=0, emptyTurns=0;
  let listening=null, talking=null, waiting=null, timeout=null, selected='';
  let draft='', segment='', finishing=false;
  const messages={idle:'Microphone off.',starting:'Opening microphone…',listening:'Listening…',
    ready:'Mic paused. Tap Listen again or Done & send.',waiting:'Thinking…',speaking:'Speaking…',preview:'Playing voice sample…'};
  const announce=(next,message=messages[next])=>{
    phase=next;
    state({phase,active,canFinish:active && ['listening','starting','ready'].includes(phase),ready:phase==='ready',interruptible:active && (phase==='speaking'||phase==='waiting'),message});
  };
  function clearTimer() {
    if (timeout!==null) timers.cancel(timeout);
    timeout=null;
  }
  function cancelVoice() {
    if (!talking) return;
    talking=null;
    try { synth.cancel(); } catch {}
  }
  function stop(message=messages.idle) {
    run++; active=false; emptyTurns=0; draft=''; segment=''; finishing=false;
    clearTimer();
    const previous=listening; listening=null;
    try { previous?.abort(); } catch {}
    const request=waiting; waiting=null;
    request?.abort();
    cancelVoice();
    if (!destroyed) announce('idle',message);
  }
  const still=stamp=>!destroyed && active && run===stamp && visible();
  function expireIfHidden() {
    if (!visible() && (active || talking)) stop();
  }
  function schedule(stamp,delay=150) {
    clearTimer();
    timeout=timers.later(()=>{
      timeout=null;
      expireIfHidden();
      if (still(stamp)) begin(stamp);
    },delay);
  }
  const allowedVoices=()=>Array.from(synth.getVoices?.()||[]).filter(v=>v && typeof v.voiceURI==='string' && v.voiceURI);
  function speak(text,{preview=false,stamp=run}={}) {
    if (destroyed || !visible() || (!preview && !still(stamp))) return;
    if (listening) return;
    const reply=typeof text==='string'?text.trim().slice(0,1800):'';
    if (!reply) {
      if (!preview && still(stamp)) schedule(stamp);
      else announce('idle');
      return;
    }
    const current=selected && allowedVoices().find(v=>v.voiceURI===selected);
    if (selected && !current) {
      stop('That voice is no longer available. Choose another voice.');
      return;
    }
    let utterance;
    try { utterance=new Utterance(reply); } catch { stop('Voice playback is unavailable.'); return; }
    if (current) utterance.voice=current;
    utterance.lang=current?.lang || locale;
    talking=utterance;
    const finish=(failed=false,expired=false)=>{
      if (run!==stamp || talking!==utterance || destroyed) return;
      clearTimer();
      talking=null;
      if (expired) { try { synth.cancel(); } catch {} }
      expireIfHidden();
      if (failed) {
        stop('This voice did not play. Choose another voice or use text.');
      } else if (!preview && still(stamp)) {
        announce('starting');
        schedule(stamp);
      } else if (!active) announce('idle');
    };
    utterance.onend=()=>finish();
    utterance.onerror=()=>finish(true);
    announce(preview?'preview':'speaking');
    timeout=timers.later(()=>finish(true,true),Math.min(90000,15000+reply.length*90));
    try { synth.speak(utterance); } catch { finish(true); }
  }
  let segmentWasHeard=false;
  function accumulate(){
    segmentWasHeard=!!segment;
    if (segment) draft=(draft+' '+segment).trim().slice(0,4000);
    segment='';
  }
  function pauseCapture(message){
    clearTimer();
    const old=listening;listening=null;
    accumulate();
    try{old?.abort();}catch{}
    if(active)announce('ready',message);
  }
  async function finishDraft(stamp){
    clearTimer();finishing=false;
    if(!still(stamp)||waiting||talking)return;
    const words=draft.trim();
    if(!words){announce('ready','No words captured yet. Tap Listen again or type your scope.');return;}
    const request=new AbortController();waiting=request;
    announce('waiting');
    let reply;
    try {reply=await send(words,{signal:request.signal});}
    catch {
      if(still(stamp)&&waiting===request){waiting=null;announce('ready','Could not send your scope. Tap Done & send to retry, or keep talking.');}
      return;
    }
    expireIfHidden();
    if(!still(stamp)||waiting!==request)return;
    waiting=null;
    const text=typeof reply==='string'?reply:reply?.reply;
    if(typeof text!=='string'||!text.trim()){
      announce('ready','No reply came back. Tap Done & send to retry.');return;
    }
    draft='';emptyTurns=0;
    speak(text,{stamp});
  }
  function begin(stamp) {
    if (!still(stamp) || talking || waiting || listening) return;
    let recognition;
    try { recognition=new Recognition(); }
    catch { stop('Microphone unavailable. You can still type.'); return; }
    listening=recognition;
    recognition.lang=locale;
    recognition.continuous=true;
    recognition.interimResults=false;
    recognition.maxAlternatives=1;
    segment='';
    const fresh=()=>listening===recognition && still(stamp);
    recognition.onstart=()=>{
      expireIfHidden();
      if (fresh()) {
        if(finishing)return;
        clearTimer();
        timeout=timers.later(()=>{if(fresh()) pauseCapture('Mic paused after 90 seconds. Tap Listen again or Done & send.');},90_000);
        announce('listening','Listening. Tap Done & send when your whole scope is in.');
      }
      else { try { recognition.abort(); } catch {} }
    };
    recognition.onresult=event=>{
      expireIfHidden();
      if (!fresh()) return;
      segment=Array.from(event.results||[]).filter(row=>row.isFinal)
        .map(row=>row[0]?.transcript||'').join(' ').trim().slice(0,2000);
    };
    recognition.onerror=event=>{
      if (!fresh()) return;
      if (event.error==='no-speech') return;
      if (event.error==='not-allowed' || event.error==='service-not-allowed') {
        pauseCapture('Microphone access was denied. Allow access to continue. Tap Done & send to use what was already captured.');
      } else {
        pauseCapture('Mic disconnected. Tap Listen again or Done & send.');
      }
    };
    recognition.onend=()=>{
      expireIfHidden();
      if (!fresh()) return;
      listening=null;
      clearTimer();
      accumulate();
      if(finishing){void finishDraft(stamp);return;}
      if(!segmentWasHeard && ++emptyTurns>2){
        announce('ready');return;
      }
      if(segmentWasHeard)emptyTurns=0;
      announce('starting','Still listening. Pauses do not send your scope.');
      schedule(stamp,350);
    };
    announce('starting');
    timeout=timers.later(()=>{if (fresh()) stop('Microphone did not start. Tap Talk to try again.');},20_000);
    try { recognition.start(); }
    catch { stop('Microphone unavailable. Tap Talk to try again or use text.'); }
  }
  return {
    start() {
      if (destroyed || active || !visible()) return;
      stop();
      active=true;
      begin(run);
    },
    stop,
    resume() {
      if(!destroyed&&active&&phase==='ready'&&visible()){emptyTurns=0;begin(run);}
    },
    done() {
      if(!active||destroyed||!visible()||finishing||!['listening','starting','ready'].includes(phase))return;
      const stamp=run;clearTimer();finishing=true;
      if(!listening){accumulate();void finishDraft(stamp);return;}
      const current=listening;
      timeout=timers.later(()=>{
        if(!still(stamp)||!finishing)return;
        if(listening===current){listening=null;accumulate();try{current.abort();}catch{}}
        void finishDraft(stamp);
      },1700);
      try{current.stop();}catch{
        listening=null;accumulate();try{current.abort();}catch{}
        void finishDraft(stamp);
      }
    },
    interrupt() {
      if (!active || destroyed || !visible() || (phase!=='speaking'&&phase!=='waiting')) return;
      const request=waiting; waiting=null;
      ++run;
      clearTimer();
      request?.abort();
      cancelVoice();
      announce('starting');
      schedule(run);
    },
    select(uri) {
      if (destroyed)return;
      if ((active||talking) && uri!==selected) stop('Voice changed. Tap Talk to resume.');
      selected=typeof uri==='string'?uri:'';
    },
    voices: allowedVoices,
    speakText(text) {
      if (destroyed || !visible()) return;
      stop();
      speak(text,{preview:true});
    },
    hidden:expireIfHidden,
    destroy() {
      stop();
      destroyed=true;
    },
  };
}

export function mountManagerVoice(parent,{send,locale,window:win=globalThis.window,document:doc=win?.document}={}) {
  if (!parent || !doc || !win) throw new TypeError('Voice requires a browser mount element.');
  const root=doc.createElement('section');
  root.className='superior-manager-voice';
  root.setAttribute('aria-label','Voice controls');
  parent.append(root);
  const element=(tag,text,host=root)=>{
    const node=doc.createElement(tag);
    if (text) node.textContent=text;
    host.append(node);
    return node;
  };
  const status=element('p','Microphone off.');
  status.setAttribute('role','status');
  status.setAttribute('aria-live','polite');
  let talk,cut,preview,done,resume;
  const controller=(win.isSecureContext!==false && createManagerVoiceController({
    Recognition:win.SpeechRecognition||win.webkitSpeechRecognition,Utterance:win.SpeechSynthesisUtterance,
    synth:win.speechSynthesis,send,visible:()=>!doc.hidden,
    locale:locale || doc.documentElement.lang || 'en-US',state:({phase,active,interruptible,canFinish,ready,message})=>{
      const engaged=active || phase==='preview';
      talk.textContent=engaged?'Stop':'Talk';
      talk.setAttribute('aria-pressed',String(engaged));
      cut.disabled=!interruptible;
      done.disabled=!canFinish;
      resume.hidden=!ready;
      preview.disabled=active || phase==='preview';
      status.textContent=message;
    },
  }));
  if (!controller) {
    status.textContent='Voice is not available in this browser. You can still type.';
    return {destroy:()=>root.remove(),stop:()=>{},speakText:()=>{}};
  }
  const actions=element('div','');
  actions.className='superior-manager-voice-actions';
  talk=element('button','Talk',actions); talk.type='button';
  talk.setAttribute('aria-pressed','false');
  talk.onclick=()=>talk.getAttribute('aria-pressed')==='true'?controller.stop():controller.start();
  done=element('button','Done & send',actions);done.type='button';done.disabled=true;
  done.onclick=()=>controller.done();
  resume=element('button','Listen again',actions);resume.type='button';resume.hidden=true;
  resume.onclick=()=>controller.resume();
  cut=element('button','Interrupt',actions); cut.type='button';cut.disabled=true;
  cut.onclick=()=>controller.interrupt();
  const chooser=element('label','Reply voice ');
  const picker=element('select','',chooser);
  preview=element('button','Preview voice',actions);preview.type='button';
  preview.onclick=()=>controller.speakText('This is the voice you selected.');
  const details=element('small','Tap Talk, give your full scope, then tap Done & send. Stop discards an unsent turn. Your browser may process speech online.');
  details.className='superior-manager-voice-note';
  const storageKey='superior-private-manager-reply-voice-v1';
  let selected='';
  try { selected=win.localStorage.getItem(storageKey)||''; } catch {}
  function refresh() {
    const list=[...new Map(controller.voices().map(v=>[v.voiceURI,v])).values()];
    picker.replaceChildren();
    const option=(value,label)=>{
      const opt=element('option',label,picker);opt.value=value;
    };
    option('','Device default');
    for (const v of list) option(v.voiceURI,(v.name||'Voice')+' · '+v.lang+(v.localService===false?' (online)':''));
    if (selected && list.some(v=>v.voiceURI===selected)) picker.value=selected;
    else if (selected) {
      option(selected,'Selected voice unavailable');
      picker.value=selected;
    }
    controller.select(picker.value);
  }
  picker.onchange=()=>{
    selected=picker.value; controller.select(selected);
    try { win.localStorage.setItem(storageKey,selected); } catch {}
  };
  const hide=()=>controller.stop();
  const visibility=()=>controller.hidden();
  win.speechSynthesis.addEventListener?.('voiceschanged',refresh);
  win.addEventListener('pagehide',hide);
  doc.addEventListener('visibilitychange',visibility);
  refresh();
  return {
    stop:()=>controller.stop(),
    speakText:text=>controller.speakText(text),
    destroy() {
      controller.destroy();
      win.speechSynthesis.removeEventListener?.('voiceschanged',refresh);
      win.removeEventListener('pagehide',hide);
      doc.removeEventListener('visibilitychange',visibility);
      root.remove();
    },
  };
}

export function fixMotion(parts) {
 const replace=(input,from,to)=>{if(input.split(from).length!==2)throw Error('Unexpected Personal source around '+from.slice(0,70));return input.replace(from,()=>to);};
 const key='personal-scripts.mjs',prior=parts[key],prefix='export const chatScript=';
 const line=prior.split('\n').find(x=>x.startsWith(prefix));
 if(!line)throw Error('No chat script');
 let js=JSON.parse(line.slice(prefix.length).replace(/;\s*$/,''));
 const start=js.indexOf('let actionTimeout;'),end=js.indexOf(' const outfit=/^',start);
 if(start<0||end<0)throw Error('No avatar controls');
 js=js.slice(0,start)+`let actionTimeout;
const studioStatus=document.querySelector('#personal-studio-status');
function stopMove(){
 clearTimeout(actionTimeout);
 const wasPose=frame.dataset.action==='wave';
 delete frame.dataset.action;
 if(wasPose)renderProfile();
}
function perform(action,{reveal=false}={}){
 stopMove();
 if(action==='still'){studioStatus.textContent='Movement stopped.';return;}
 const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
 if(frame.hidden){studioStatus.textContent='The avatar is hidden. Turn on Avatar display first.';return;}
 if(reveal){source.blur();frame.scrollIntoView({block:'center',behavior:'instant'});}
 if(reduced&&action!=='wave'){studioStatus.textContent='Your device has Reduce motion on. Try Greet to see a still pose.';return;}
 if(action==='wave'){
  frame.dataset.pose='standing';
  portrait.src='/owner/personal/avatar-casual.webp';
 }
 void frame.offsetWidth;
 frame.dataset.action=action;
 studioStatus.textContent={dance:'Dance sway playing',pose:'Pose playing',wave:reduced?'Greeting pose':'Greeting pose playing'}[action];
 actionTimeout=setTimeout(()=>{stopMove();studioStatus.textContent='';},action==='dance'?5300:3200);
}
function avatarCommand(prompt){
 const command=prompt.toLowerCase().trim().replace(/^please\\s+/,'').replace(/[.!?]+$/,'');
 const move=/^(?:can you |would you |i want you to )?(?:please )?(?:(?:do (?:a |little )?)?(dance|pose|wave)(?: for me)?|dance a little(?: for me)?|strike a pose|say hello with a wave|wave at me|stop (?:moving|dancing))(?: please)?$/.exec(command);
 if(move){
  const kind=move[1]||(command.includes('stop ')||command.startsWith('stop ')?'still':command.includes('pose')?'pose':command.includes('wave')?'wave':'dance');
  perform(kind,{reveal:kind!=='still'});
  return /^(?:Your device|The avatar)/.test(studioStatus.textContent)?studioStatus.textContent:{dance:'Here’s a little dance sway.',pose:'Here’s a pose.',wave:'Hello there.',still:'I’ll stay still.'}[kind];
 }
`+js.slice(end);
 js=replace(js,"clearTimeout(actionTimeout);delete frame.dataset.action;studioStatus.textContent='';","stopMove();studioStatus.textContent='';");
 js=replace(js,"const picker=document.querySelector('#personal-outfit');","stopMove();\n const picker=document.querySelector('#personal-outfit');");
 parts[key]=replace(prior,line,prefix+JSON.stringify(js)+';');
 let css=parts['personal-routes.mjs'];
 // Append dedicated action rules after the idle/listening/speaking rules so speech cannot hide an action.
 css=replace(css,"const unlockJs=", `const studioPriority=\`
#personal-portrait[data-action=dance] #personal-avatar{animation:studio-action-dance 1.3s ease-in-out 4 !important}
#personal-portrait[data-action=pose] #personal-avatar{animation:studio-action-pose 3.1s ease-in-out !important}
#personal-portrait[data-action=wave] #personal-avatar{animation:studio-action-greet 3.15s ease-in-out !important}
@keyframes studio-action-dance{0%,100%{transform:translateX(0) rotate(0)}25%{transform:translate(-6%,-2%) rotate(-6deg)}75%{transform:translate(6%,-2%) rotate(6deg)}}
@keyframes studio-action-pose{0%,100%{transform:scale(1)}24%,76%{transform:translate(-2%,-1%) scale(1.10) rotate(-4deg)}}
@keyframes studio-action-greet{0%,100%{transform:scale(1)}25%,75%{transform:translateY(-1.5%) rotate(2deg) scale(1.035)}}
@media(prefers-reduced-motion:reduce){#personal-portrait[data-action] #personal-avatar{animation:none !important}}
\`;
const unlockJs=`);
 css=replace(css,"'style.css':[css,","'style.css':[css+studioPriority,");
 css=replace(css,'<option value="adult">Adult fiction</option>','<option value="adult">More playful</option>');
 parts['personal-routes.mjs']=css;
 return parts;
}

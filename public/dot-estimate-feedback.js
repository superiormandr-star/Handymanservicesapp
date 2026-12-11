'use strict';
(() => {
  const e=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
  const endpoint='/api/dot/estimate-feedback/';
  const states={open:'Awaiting owner review',reviewed:'Reviewed by owner',resolved:'Resolved'};
  const request=async(url,{headers={},data}={})=>{
    const res=await fetch(endpoint+url,{method:data?'POST':'GET',headers:{...headers,...(data?{'Content-Type':'application/json'}:{})},body:data?JSON.stringify(data):undefined,cache:'no-store',redirect:'error'});
    if(!res.ok)throw new Error(res.status===503?'Estimate feedback is not available right now.':res.status===404||res.status===401?'Estimate feedback cannot be opened for this account.':'Could not save or load estimate feedback. Check the form and try again.');
    return res.json();
  };
  function feedbackList(container,entries){
    const list=e('ul');
    for(const item of entries){
      const li=e('li');
      const role=item.role==='customer'?'Customer':item.role==='professional'?'Professional':'Contractor';
      const kind=item.kind==='complaint'?'Private complaint':item.kind==='clarification'?'Clarification':'Comment';
      li.append(e('strong',role+' · '+kind),e('p',item.body));
      const minutes=Date.parse(item.createdAt);
      if(Number.isFinite(minutes))li.append(e('small',new Date(minutes).toLocaleString()));
      if(item.reviewState&&states[item.reviewState])li.append(' · ',e('small',states[item.reviewState]));
      list.append(li);
    }
    container.replaceChildren(list.childElementCount?list:e('p','No feedback yet.'));
  }
  function mount(target,{estimateId,role,getKey,division=false}={}){
    if(!target||!['customer','contractor','professional'].includes(role)||typeof getKey!=='function'||!/^[a-f0-9-]{36}$/.test(estimateId||''))return;
    const panel=e('details'), summary=e('summary','Estimate feedback and complaints'), status=e('p'), history=e('div');
    status.setAttribute('role','status');
    const form=e('form'), kindLabel=e('label','Feedback type'), kind=e('select');
    for(const [value,label] of [['clarification','Ask for clarification'],['comment','Write a comment'],['complaint','Private complaint to the owner']]){
      const option=e('option',label);option.value=value;kind.append(option);
    }
    kindLabel.append(' ',kind);
    const codeLabel=e('label','Clarification to request'), code=e('select');
    for(const [value,label] of [['scope','What is included'],['timing','Start date and duration'],['materials','Who provides materials']]){
      const option=e('option',label);option.value=value;code.append(option);
    }
    codeLabel.append(' ',code);
    const bodyLabel=e('label','Your feedback'), body=e('textarea');
    body.rows=3;body.maxLength=1000;body.minLength=3;
    bodyLabel.append(' ',body);
    const note=e('p'), send=e('button','Save feedback');send.type='submit';
    form.append(kindLabel,e('br'),codeLabel,bodyLabel,note,send);
    panel.append(summary,status,history,form);
    target.append(panel);
    let selected=false, pending;
    const display=()=>{
      const preset=kind.value==='clarification';
      bodyLabel.hidden=preset;body.required=!preset;
      codeLabel.hidden=!preset;
      note.textContent=preset?'The other party can see this predefined request. No contact information is included.'
        :kind.value==='complaint'?'Only you and the owner can see this complaint.'
        :selected?'You and the other party on this selected estimate can see this comment.'
        :'Only you can see this comment unless this estimate is selected.';
      if(!preset)note.append(' Do not include personal details, contact information, links, or addresses.');
    };
    const authed=key=>({[role==='customer'?'x-customer-key':role==='professional'?'x-pro-token':'x-contractor-key']:key});
    const path=(division?'division/':'')+estimateId;
    const load=async(key)=>{
      const data=await request(path,{headers:authed(key)});
      if(!panel.isConnected||getKey()!==key)return;
      selected=data.selected===true;
      feedbackList(history,Array.isArray(data.entries)?data.entries:[]);
      form.hidden=false;
      display();
    };
    form.hidden=true;
    display();
    kind.addEventListener('change',display);
    panel.addEventListener('toggle', async()=>{
      if(!panel.open)return;
      const key=getKey();
      if(!key)return;
      status.textContent='Loading feedback…';
      try{await load(key);if(getKey()===key)status.textContent='';}
      catch(err){if(getKey()===key)status.textContent=err.message;}
    });
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      const key=getKey();
      if(!key||send.disabled)return;
      const data=kind.value==='clarification'?{kind:kind.value,code:code.value}:{kind:kind.value,body:body.value};
      const value=JSON.stringify(data);
      if(!pending||pending.value!==value)pending={value,id:crypto.randomUUID()};
      send.disabled=true;
      status.textContent='Saving feedback…';
      try{
        await request(path,{headers:authed(key),data:{...data,requestId:pending.id}});
        if(getKey()!==key||!panel.isConnected)return;
        pending=null;body.value='';
        status.textContent='Feedback saved.';
        try{await load(key);}catch{status.textContent='Feedback saved. Close and reopen this section to reload the list.';}
      }catch(err){if(getKey()===key)status.textContent=err.message;}
      finally{send.disabled=false;}
    });
    return panel;
  }
  window.dotEstimateFeedback={mount};
})();

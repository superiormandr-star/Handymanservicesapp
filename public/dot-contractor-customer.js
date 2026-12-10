(() => {
  const box=document.querySelector('#customer-job-dashboard');
  if(!box)return;
  const pane=document.createElement('section');
  pane.hidden=true;
  document.querySelector('#customer-job-bids').after(pane);
  const view=()=>location.hash.match(/^#my-job\/([a-f0-9-]{36})\/([a-f0-9]{64})$/);
  const make=(type,text)=>{const el=document.createElement(type);el.textContent=text;return el;};
  async function request(id,key,action='',body){
    const response=await fetch('/api/dot/contractor/customer/'+id+action,{method:body?'POST':'GET',
      headers:{'x-customer-key':key,...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
    const data=await response.json();
    if(!response.ok)throw Error(data.error);
    return data;
  }
  const usd=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n/100);
  async function render(){
    const m=view();
    pane.hidden=true;pane.replaceChildren();
    if(!m)return;
    const [original,id,key]=m;
    let data;
    try{data=await request(id,key);}catch{return;}
    if(original!==location.hash || !data.estimates.length)return;
    pane.hidden=false;
    const status=make('p','');status.setAttribute('role','status');
    pane.append(make('h3','Licensed contractor estimates'),status);
    for(const e of data.estimates){
      const card=make('article','');
      card.append(make('h4',e.business+' · '+usd(e.totalCents)),make('p','Scope: '+e.scope),make('p','Materials: '+e.materials),make('p','Signed by '+e.signedBy));
      if(e.lineItems.length){
        const list=make('ul','');
        for(const item of e.lineItems)list.append(make('li',item.label+' — '+usd(item.cents)));
        card.append(list);
      }
      if(!data.selectedEstimateId){
        const select=make('button','Select this contractor');
        select.type='button';card.append(select);
        select.onclick=async()=>{
          if(!confirm('Share your private job contact details with this contractor only?'))return;
          select.disabled=true;
          try{await request(id,key,'/select',{estimateId:e.id});await render();}
          catch(err){status.textContent=err.message;select.disabled=false;}
        };
      }
      if(data.selectedEstimateId===e.id){
        card.append(make('p','Selected. Only this contractor has your private contact details.'));
        const form=make('form',''), label=make('label','Rate this contractor: '), stars=make('select','');
        for(let n=1;n<=5;n++){const option=make('option',String(n));option.value=String(n);stars.append(option);}
        stars.value='5';
        label.append(stars);form.append(label,make('button','Save rating'));
        form.onsubmit=async event=>{
          event.preventDefault();
          try{await request(id,key,'/rating',{stars:Number(stars.value)});form.remove();status.textContent='Rating saved.';}
          catch(err){status.textContent=err.message;}
        };
        card.append(form);
      }
      pane.append(card);
    }
  }
  window.addEventListener('hashchange',render);
  document.querySelector('#customer-job-refresh')?.addEventListener('click',render);
  render();
})();

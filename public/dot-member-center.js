'use strict';
(() => {
  const byId = id => document.getElementById(id);
  const form = byId('member-access'), role = byId('member-role'), keyInput = byId('member-key');
  const status = byId('member-status'), results = byId('memberships'), clear = byId('member-clear');
  const label = {
    cancel: 'Request cancellation', resubscribe: 'Resubscribe', buyCredits: 'Buy additional credits'
  };
  const roles = new Set(['customer','contractor','professional','bids','business-management']);
  const requestedRole=new URLSearchParams(location.search).get('role');
  if(roles.has(requestedRole))role.value=requestedRole;
  const fromCustomerJob=requestedRole==='customer'&&location.hash==='#available-memberships';
  if(fromCustomerJob){
    const back=document.createElement('a');
    back.href='/#customers';back.textContent='Back to My jobs';
    form.before(back);
  }
  if(requestedRole==='contractor'){
    const back=document.createElement('a');
    back.href='/contractor-workspace';back.textContent='Back to Construction Site B';
    form.before(back);
  }
  const unknown = 'Not verified';
  let auth = null, epoch = 0;
  const pending = new Map();
  const list = value => Array.isArray(value) ? value : [];
  const field = value => typeof value === 'string' && value.trim() ? value : unknown;
  const count = value => Number.isSafeInteger(value) && value >= 0 ? value.toLocaleString() : unknown;
  const date = value => {
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return unknown;
    return new Intl.DateTimeFormat(undefined, {dateStyle:'medium', timeStyle:'short'}).format(new Date(value));
  };
  const money = (value,currency) => {
    if (!Number.isSafeInteger(value) || typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) return unknown;
    try {return new Intl.NumberFormat(undefined,{style:'currency',currency}).format(value/100);}
    catch {return unknown;}
  };
  const el = (tag, value, className) => {
    const node = document.createElement(tag);
    if (value !== undefined) node.textContent = value;
    if (className) node.className = className;
    return node;
  };
  const safePath = value => {
    if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(value)) return null;
    try {const u = new URL(value,location.origin); return u.origin === location.origin ? u.href : null;}
    catch {return null;}
  };
  const pathLink = (value,text) => {
    const path = safePath(value);
    if (!path) return null;
    const link = el('a',text);
    link.href = path;
    link.rel = 'noreferrer';
    return link;
  };
  const headers = current => ({'x-membership-role':current.role,'x-membership-key':current.key});
  const clearView = () => {
    epoch++;
    auth = null;
    pending.clear();
    keyInput.value = '';
    results.replaceChildren();
    status.textContent = '';
    clear.hidden = true;
  };
  clear.addEventListener('click',() => {clearView(); role.focus();});
  role.addEventListener('change',clearView);
  // Clear in-page credentials and private details before a cached back navigation.
  window.addEventListener('pagehide',clearView);
  function facts(values) {
    const dl = el('dl');
    for (const [name,value] of values) {
      const row = el('div');
      row.append(el('dt',name),el('dd',value));
      dl.append(row);
    }
    return dl;
  }
  function history(title,value,renderer,className) {
    const section = el('section');
    section.append(el('h3',title));
    if (!Array.isArray(value)) section.append(el('p',unknown));
    else if (value.length === 0) section.append(el('p','No entries reported.'));
    else {
      const ul = el('ul',undefined,className);
      for (const record of value) ul.append(renderer(record || {}));
      section.append(ul);
    }
    return section;
  }
  const benefitText = value => typeof value === 'string' ? value : typeof value?.label === 'string' ? value.label : '';
  async function actionFor(memberId, action, button, feedback, currentEpoch) {
    if (!auth || epoch !== currentEpoch) return;
    if (action === 'cancel' && !window.confirm('Request cancellation for this membership? Review the membership details before continuing.')) return;
    if (action === 'resubscribe' && !window.confirm('Start replacement checkout for this membership? Review the price and terms at PayPal before approving.')) return;
    const move = JSON.stringify([memberId,action]);
    const requestId = pending.get(move) || crypto.randomUUID();
    pending.set(move,requestId);
    button.disabled = true;
    feedback.textContent = 'Sending request…';
    try {
      const res = await fetch('/api/membership-center/' + encodeURIComponent(memberId) + '/actions', {
        method:'POST', headers:{...headers(auth),'Content-Type':'application/json'},
        cache:'no-store',redirect:'error',body:JSON.stringify({action,requestId})
      });
      if (epoch !== currentEpoch) return;
      if (!res.ok) {
        feedback.textContent = 'The request could not be verified. If you retry, the same request will be used.';
        button.disabled = false;
        return;
      }
      const data = await res.json();
      if (epoch !== currentEpoch) return;
      if (action === 'resubscribe' && data?.state === 'checkout_required') {
        const checkout = new URL(data.checkoutUrl);
        if (checkout.origin !== 'https://www.paypal.com' || checkout.username || checkout.password) throw new Error('Unverified checkout');
        const link = el('a','Continue to PayPal');
        link.href = checkout.href; link.rel = 'noreferrer';
        feedback.textContent = 'Replacement checkout is available. No payment is confirmed. ';
        feedback.append(link); return;
      }
      if (!['accepted','confirmation_required'].includes(data?.state)) throw new Error('Unrecognized response');
      feedback.textContent = data.state === 'accepted'
        ? 'The request was accepted. This does not confirm any change or charge.'
        : 'An additional confirmation is required. No change or charge is confirmed.';
      const next = pathLink(data.nextPath,'Continue to review');
      if (next) feedback.append(' ',next);
      else if (data.state === 'confirmation_required') feedback.append(' No verified next step was provided.');
    } catch {
      if (epoch !== currentEpoch) return;
      button.disabled = false;
      feedback.textContent = 'Could not verify the request. If you retry, the same request will be used.';
    }
  }
  function receiptButton(value, memberId, currentEpoch) {
    const safe = safePath(value);
    if (!safe || typeof memberId !== 'string') return null;
    const url = new URL(safe);
    const prefix = '/api/membership-center/' + encodeURIComponent(memberId) + '/receipts/';
    if (!url.pathname.startsWith(prefix) || !/^[A-Za-z0-9_-]+$/.test(url.pathname.slice(prefix.length)) || url.search || url.hash) return null;
    const button = el('button','Download receipt','quiet'), feedback = el('span');
    button.type = 'button';
    feedback.setAttribute('role','status');
    button.addEventListener('click',async () => {
      if (!auth || epoch !== currentEpoch) return;
      button.disabled = true;
      feedback.textContent = ' Checking receipt…';
      try {
        const res = await fetch(url.href,{headers:headers(auth),cache:'no-store',redirect:'error'});
        if (!res.ok || res.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/pdf') throw new Error('Receipt unavailable');
        const pdf = await res.blob();
        if (epoch !== currentEpoch) return;
        if (await pdf.slice(0,5).text() !== '%PDF-' || epoch !== currentEpoch) throw new Error('Invalid receipt');
        const blob = URL.createObjectURL(pdf);
        const link = el('a');
        link.href = blob;
        link.download = 'superior-proconnect-receipt.pdf';
        link.click();
        setTimeout(() => URL.revokeObjectURL(blob),1000);
        feedback.textContent = ' Receipt download started.';
      } catch {
        if (epoch === currentEpoch) feedback.textContent = ' This receipt is unavailable.';
      } finally {
        button.disabled = false;
      }
    });
    const wrapper = el('span');
    wrapper.append(' ',button,feedback);
    return wrapper;
  }
  function card(member,currentEpoch) {
    const item = el('article');
    item.append(el('h2',field(member.label)), facts([
      ['Membership status',field(member.status)],['Monthly price',money(member.monthlyCents,'USD')],
      ['Next billing',date(member.nextBillingAt)],['Paid through',date(member.paidThroughAt)]
    ]));
    item.append(history('Package benefits',member.benefits,b => el('li',field(benefitText(b)))));
    item.append(history('Recent billing history',member.billingHistory,bill => {
      const row = el('li', `${date(bill.at)} · ${money(bill.amountCents,bill.currency)} · ${field(bill.status)}`);
      const receipt = receiptButton(bill.receiptPath,member.id,currentEpoch);
      if (receipt) row.append(receipt);
      return row;
    },'billing'));
    const credits = member.creditCycle;
    item.append(el('h3','Credits'));
    if (credits && typeof credits === 'object') {
      item.append(facts([
        ['Included',count(credits.included)],['Included used',count(credits.used)],['Included remaining',count(credits.remaining)],
        ['Purchased',count(credits.purchased)],['Purchased used',count(credits.purchasedUsed)],
        ['Purchased remaining',count(credits.purchasedRemaining)],['Credit renewal',date(credits.renewsAt)]
      ]));
    } else item.append(el('p',member.creditMode==='none'?'This package does not include credits.':unknown));
    if (member.creditMode!=='none')item.append(history('Recent credit usage',member.creditUsageHistory??credits?.usage,usage =>
      el('li',`${date(usage.at)} · ${field(usage.project)} · Quantity: ${count(usage.quantity)} · ${field(usage.source)}`),'usage'));
    const actions = el('div',undefined,'controls');
    const feedback = el('p');
    feedback.setAttribute('role','status');
    for (const name of Object.keys(label)) {
      if (member.actions?.[name] !== true || typeof member.id !== 'string' || !member.id) continue;
      const button = el('button',label[name], name === 'cancel' ? 'quiet' : undefined);
      button.type = 'button';
      button.addEventListener('click',() => actionFor(member.id,name,button,feedback,currentEpoch));
      actions.append(button);
    }
    if (actions.childElementCount) item.append(actions,feedback);
    return item;
  }
  function purchasePanel(options, current, currentEpoch) {
    const keyHeader={customer:'x-customer-account',contractor:'x-contractor-key',bids:'x-service-purchaser-key','business-management':'x-service-purchaser-key'}[current.role];
    if(!keyHeader||!options.length)return null;
    const section=el('section');section.append(el('h2','Available memberships'));
    for(const option of options){
      if(!option||typeof option.packageKey!=='string'||typeof option.label!=='string'||!Number.isSafeInteger(option.monthlyCents))continue;
      const block=el('div'),info=el('p',option.label+' · '+money(option.monthlyCents,'USD')+' per month');
      const button=el('button','Review recurring checkout'),feedback=el('p');
      button.type='button';feedback.setAttribute('role','status');
      block.append(info,button,feedback);section.append(block);
      button.addEventListener('click',async()=>{
        if(epoch!==currentEpoch||auth!==current||!window.confirm('Review '+option.label+' at '+money(option.monthlyCents,'USD')+' per month? Payment is not approved here.'))return;
        button.disabled=true;feedback.textContent='Preparing checkout…';
        try{
          const res=await fetch('/api/membership-checkout',{method:'POST',headers:{[keyHeader]:current.key,'Content-Type':'application/json'},
           cache:'no-store',redirect:'error',body:JSON.stringify({packageKey:option.packageKey})});
          if(epoch!==currentEpoch)return;
          if(!res.ok)throw Error('Checkout unavailable');
          const data=await res.json(),target=new URL(data.checkoutUrl);
          if(data.status!=='APPROVAL_PENDING'||target.origin!=='https://www.paypal.com'||target.username||target.password)throw Error('Unverified checkout');
          const link=el('a','Continue to PayPal');link.href=target.href;link.rel='noreferrer';
          feedback.textContent='Review the subscription before approving. ';feedback.append(link);
        }catch{if(epoch===currentEpoch){feedback.textContent='Checkout isn’t available right now. No payment was confirmed.';button.disabled=false;}}
      });
    }
    return section.childElementCount>1?section:null;
  }
  form.addEventListener('submit',async event => {
    event.preventDefault();
    const selectedRole = role.value;
    let key = keyInput.value.trim();
    if (!key && selectedRole === 'customer') {
      try {key = sessionStorage.getItem('spc-customer') || '';} catch {}
    }
    // Preserve action request IDs while reloading the same active view.
    if (auth?.role !== selectedRole || auth?.key !== key) pending.clear();
    auth = null;
    const currentEpoch = ++epoch;
    keyInput.value = '';
    results.replaceChildren();
    clear.hidden = true;
    if (!roles.has(selectedRole) || !key || /[^\x21-\x7e]/.test(key)) {status.textContent = 'Enter an access key for that account type.'; return;}
    const current = {role:selectedRole,key};
    status.textContent = 'Checking your memberships…';
    clear.hidden = false;
    try {
      const res = await fetch('/api/membership-center',{headers:headers(current),cache:'no-store',redirect:'error'});
      if (currentEpoch !== epoch) return;
      if (!res.ok) {
        status.textContent = [401,403].includes(res.status) ? 'The role or access key could not be verified.' : 'Membership information is unavailable right now.';
        return;
      }
      const data = await res.json();
      if (currentEpoch !== epoch) return;
      if (!Array.isArray(data?.memberships)) throw new Error('Unrecognized response');
      auth = current;
      results.append(...list(data.memberships).filter(x => x && typeof x === 'object').map(x => card(x,currentEpoch)));
      const purchase=purchasePanel(list(data.checkoutOptions),current,currentEpoch);
      if(purchase)results.append(purchase);
      status.textContent = results.childElementCount ? 'Your membership details are shown below.' : 'No memberships were reported for this account.';
    } catch {
      if (currentEpoch === epoch) status.textContent = 'Membership information is unavailable right now.';
    }
  });
  // Reuse only an existing customer session. Loading the view never starts checkout.
  if(fromCustomerJob){
    let sessionKey='';
    try{sessionKey=sessionStorage.getItem('spc-customer')||'';}catch{}
    if(sessionKey)form.requestSubmit();
  }
})();

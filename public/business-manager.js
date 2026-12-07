(() => {
  const host = document.createElement('div');
  const root = host.attachShadow({mode:'closed'});
  const style = document.createElement('style');
  style.textContent = `
    :host { display:block; margin:1rem 0; color-scheme:light dark }
    details { background:Canvas; color:CanvasText; border:1px solid GrayText; border-radius:12px; padding:1rem; font:inherit }
    summary { cursor:pointer; font-weight:700 }
    section, form { display:grid; gap:.65rem; margin-top:1rem }
    .turns { max-height:20rem; overflow:auto; white-space:pre-wrap; overflow-wrap:anywhere }
    article { padding:.55rem 0; border-top:1px solid GrayText }
    p { margin:.35rem 0 }
    textarea, input, select, button { font:inherit; padding:.45rem; border-radius:.35rem }
    textarea { min-height:5rem; resize:vertical; width:100%; box-sizing:border-box }
    button { cursor:pointer; width:fit-content }
    label { display:block }
    [hidden] { display:none !important }
  `;
  const panel = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = 'Superior AI Business Manager';
  const content = document.createElement('section');
  panel.append(summary, content);
  root.append(style, panel);
  const node = (tag, text, parent = content) => {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    parent.append(element);
    return element;
  };
  const status = node('p');
  status.setAttribute('role','status');
  const turns = node('div');
  turns.className = 'turns';
  turns.setAttribute('aria-label','Conversation history');
  const form = node('form');
  const label = node('label','Action',form);
  const mode = node('select',null,label);
  for (const [key, name] of Object.entries({
    chat:'Chat', remember:'Save to memory', remind:'Set a reminder', review:'Request approval',
    opportunities:'Search active federal contracts', operations:'Check operations', 'web-search':'Search parts and materials', calendar:'View upcoming calendar events', 'email-list':'Search inbox',
    'email-read':'Read email', 'email-label':'Label or categorize email', 'email-draft':'Save email draft'
  })) {
    node('option',name,mode).value = key;
  }
  const entry = node('textarea',null,form);
  entry.setAttribute('aria-label','Message or note');
  entry.maxLength = 4000;
  const whenLabel = node('label','Due date and time',form);
  const when = node('input',null,whenLabel);
  when.type = 'datetime-local';
  whenLabel.hidden = true;
  const mailboxLabel = node('label','Business mailbox',form);
  const mailbox = node('select',null,mailboxLabel);
  node('option','Superior M&R Gmail',mailbox).value = 'gmail';
  node('option','ProConnect Outlook',mailbox).value = 'outlook';
  const addressLabel = node('label','Recipient email',form);
  const address = node('input',null,addressLabel);
  address.type = 'email';
  const subjectLabel = node('label','Email subject, label ID, or category',form);
  const subject = node('input',null,subjectLabel);
  mode.onchange = () => {
    whenLabel.hidden = mode.value !== 'remind';
    mailboxLabel.hidden = !mode.value.startsWith('email-');
    addressLabel.hidden = mode.value !== 'email-draft';
    subjectLabel.hidden = !['email-draft','email-label'].includes(mode.value);
    entry.placeholder = ['email-read','email-label'].includes(mode.value) ? 'Message ID' : '';
  };
  mode.onchange();
  const submit = node('button','Submit',form);
  const tools = node('div');
  const logout = () => {
    headers = {};
    host.remove();
    turns.replaceChildren();
    tools.replaceChildren();
  };
  let headers = {};
  let revision = 0;
  async function api(data) {
    const requestRevision = revision;
    const response = await fetch('/api/admin/business-manager',{
      method:data?'POST':'GET', cache:'no-store',
      headers:{...headers,'content-type':'application/json'},body:data?JSON.stringify(data):undefined
    });
    if (requestRevision !== revision) return null;
    if (response.status === 401) { logout(); return null; }
    const result = await response.json();
    if (!response.ok) throw Error(result.error || 'Business Manager request failed.');
    return result;
  }
  function button(text, data, parent) {
    const action = node('button',text,parent);
    action.type = 'button';
    action.onclick = async () => {
      action.disabled = true;
      try { await update(data); } finally { action.disabled = false; }
    };
  }
  function render(state) {
    turns.replaceChildren();
    for (const turn of state.messages ?? []) {
      const item = node('article',null,turns);
      node('p','You · '+turn.source,item);
      node('p',turn.prompt,item);
      node('p','Business Manager',item);
      node('p',turn.reply,item);
    }
    turns.scrollTop = turns.scrollHeight;
    tools.replaceChildren();
    for (const [key,title] of [['memory','Business memory'],['reminders','Open reminders'],['approvals','Owner review'],['calls','Phone messages']]) {
      const group = node('details',null,tools);
      const entries = state[key] ?? [];
      node('summary',title+' ('+entries.length+')',group);
      for (const item of entries) {
        const row = node('article',null,group);
        node('p',item.note ?? item.draft ?? item.message,row);
        if (key === 'calls') node('p',item.caller+' · '+item.created_at,row);
        if (key === 'reminders') {
          const due = new Date(item.due_at);
          node('p',(due <= new Date()?'Due · ':'')+due.toLocaleString(),row);
          button('Mark complete',{action:'complete',id:item.id},row);
        }
        if (key === 'approvals') {
          button('Record approval',{action:'decide',decision:'approved',id:item.id},row);
          button('Reject',{action:'decide',decision:'rejected',id:item.id},row);
        }
      }
    }
  }
  async function update(data) {
    status.textContent = 'Working…';
    try {
      const result = await api(data);
      if (!result) return false;
      if (result.messages) render(result);
      if (result.opportunities) {
        for (const opportunity of result.opportunities) {
          const row = node('article',null,turns);
          node('p',opportunity.title,row);
          const link = node('a','View notice on SAM.gov',row);
          link.href = opportunity.url;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
        }
        status.textContent = result.opportunities.length + ' active notices found.';
      } else if (result.searchResults) {
        for (const match of result.searchResults) {
          const row = node('article',null,turns);
          const link = node('a',match.title,row);
          link.href = match.url;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          node('p',match.description,row);
        }
        status.textContent = result.searchResults.length+' results found.';
      } else if (result.calendar) {
        for (const event of result.calendar) {
          const row = node('article',null,turns);
          node('p',event.summary ?? 'Busy',row);
          node('p',event.start?.dateTime ?? event.start?.date,row);
        }
        status.textContent = result.calendar.length+' upcoming events.';
      } else if (result.email) {
        node('p',JSON.stringify(result.email,null,2),turns);
        status.textContent = data?.action === 'email-draft' ? 'Saved to the selected mailbox drafts.' : 'Mailbox request complete.';
      } else if (result.operations) {
        node('p',JSON.stringify(result.operations,null,2),turns);
        status.textContent = 'Operational check complete.';
      } else {
        status.textContent = data?.action === 'decide' ? 'Decision recorded for owner follow-up.' : '';
      }
      return true;
    } catch (error) { status.textContent = error.message; return false; }
  }
  form.onsubmit = async (event) => {
    event.preventDefault();
    const action = mode.value;
    if (!entry.value.trim() && !['operations','email-list','calendar'].includes(action)) { status.textContent = 'Enter a message or note.'; return; }
    if (action === 'remind' && !when.value) { status.textContent = 'Choose a due date and time.'; return; }
    submit.disabled = true;
    const data = {action,note:entry.value,prompt:entry.value,mailbox:mailbox.value};
    if (action === 'email-draft') Object.assign(data,{to:address.value,subject:subject.value});
    if (['email-read','email-label'].includes(action)) Object.assign(data,{id:entry.value.trim(),label:subject.value.trim()});
    if (action === 'remind') data.dueAt = new Date(when.value).toISOString();
    try { if (await update(data)) entry.value = ''; } finally { submit.disabled = false; }
  };
  panel.addEventListener('toggle',() => { if (panel.open) update(); });
  function mount(target, token) {
    if (!target) return;
    headers = token ? {'x-admin-token':token} : {};
    if (host.parentElement !== target) target.prepend(host);
  }
  document.addEventListener('owner-workspace',e => {
    if (e.detail?.token) mount(document.querySelector('#dashboard, main'),e.detail.token);
  });
  document.addEventListener('superior-manager-logout',() => { revision++; logout(); });
  if (document.currentScript?.dataset.cookie === '1') {
    let checking = false;
    const checkSession = async () => {
      if (checking) return;
      checking = true;
      try {
        const response = await fetch('/api/admin/business-manager',{cache:'no-store',headers:{'x-manager-session':'check'}});
        if (response.status === 204) mount(document.querySelector('main') ?? document.body);
        else if (response.status === 401 && host.isConnected) { revision++; logout(); }
      } catch { /* Preserve the panel during transient connectivity errors. */ }
      finally { checking = false; }
    };
    checkSession();
    setInterval(checkSession,5000);
  }
})();

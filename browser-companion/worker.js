const manager = 'https://superior-proconnect-2.superiormandr.workers.dev/opportunity/manager';
const route = new URL(manager);
const draftKey = 'managerDraft';
const expiresIn = 10 * 60 * 1000;

function validManager(value) {
  const url = URL.parse(value || '');
  return url?.origin === route.origin && [route.pathname,route.pathname+'/'].includes(url.pathname);
}

chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if (!validManager(sender.url) || sender.frameId!==0) return;
  if (message?.action==='status') {
    reply({connected:true});
    return;
  }
  if (message?.action==='open') {
    const url = URL.parse(message.url);
    if (!url || url.protocol!=='https:' || url.username || url.password) {
      reply({error:'Enter a valid HTTPS website address.'});
      return;
    }
    chrome.tabs.create({url:url.href}).then(()=>reply({opened:true}),()=>reply({error:'Chrome could not open this website.'}));
    return true;
  }
  if (message?.action==='draft') {
    chrome.storage.session.get(draftKey).then(async stored=>{
      const draft = stored[draftKey];
      await chrome.storage.session.remove(draftKey);
      reply({draft:draft && Date.now()-draft.at<expiresIn ? draft : null});
    }).catch(()=>reply({error:'Chrome could not retrieve the shared page.'}));
    return true;
  }
});

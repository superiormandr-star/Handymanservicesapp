const manager = 'https://superior-proconnect-2.superiormandr.workers.dev/opportunity/manager';
document.querySelector('#open').onclick = () => chrome.tabs.create({url:manager});
const share=document.querySelector('#share');
share.onclick = async () => {
  share.disabled=true;
  try {
    const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
    const address=URL.parse(tab?.url || '');
    if (!address || !['https:','http:'].includes(address.protocol)) throw new Error('Open a website to share its page.');
    let selection='';
    try {
      const [tabResult]=await chrome.scripting.executeScript({
        target:{tabId:tab.id},func:()=>String(window.getSelection()).slice(0,2400)
      });
      selection=tabResult.result;
    } catch { /* Page URL and title remain available when selection is restricted. */ }
    await chrome.storage.session.set({managerDraft:{
      title:(tab.title || address.hostname).slice(0,200),url:address.origin+address.pathname,selection,at:Date.now()
    }});
    await chrome.tabs.create({url:manager+'#browser-share'});
  } catch (cause) {
    document.querySelector('[role=status]').textContent=cause.message || 'Unable to share this page.';
    share.disabled=false;
  }
};

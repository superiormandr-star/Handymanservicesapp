let installPrompt;
const install = document.querySelector('#manager-install');
const instructions = document.querySelector('#manager-install-instructions');
const installStatus = document.querySelector('#manager-install-status');

if (install) {
  window.addEventListener('beforeinstallprompt', event=>{
    event.preventDefault();
    installPrompt=event;
  });
  window.addEventListener('appinstalled',()=>{
    installPrompt=undefined;
    install.hidden=true;
    if (installStatus) installStatus.textContent='ProConnect Manager was added to this device.';
  });
  if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) install.hidden=true;
  install.onclick = async () => {
    if (!installPrompt) {
      if (instructions) instructions.open=true;
      else location.href='/manager-connect#phone';
      return;
    }
    const prompt=installPrompt;
    installPrompt=undefined;
    await prompt.prompt();
  };
}

const marker='proconnect-manager-extension';
export function browserCommand(action,url) {
  return new Promise(resolve=>{
    const id=crypto.randomUUID();
    const timeout=setTimeout(()=>finish(null),900);
    const receive=event=>{
      const message=event.data;
      if (event.source===window && event.origin===location.origin && message?.source===marker &&
          message.direction==='response' && message.id===id) finish(message.result);
    };
    function finish(result) {
      clearTimeout(timeout);
      window.removeEventListener('message',receive);
      resolve(result);
    }
    window.addEventListener('message',receive);
    window.postMessage({source:marker,direction:'request',id,action,url},location.origin);
  });
}

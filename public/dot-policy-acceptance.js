(() => {
 const VERSION='spc2-2026-12-10';
 const f=document.querySelector('#customer-job-form');
 if(f&&f.elements.rulesAccepted){
  const hidden=document.createElement('input');hidden.type='hidden';hidden.name='rulesVersion';hidden.value=VERSION;f.append(hidden);
  const block=f.elements.rulesAccepted.closest('label');
  if(block){
    for(const n of block.childNodes)if(n.nodeType===Node.TEXT_NODE)n.textContent=n.textContent.replace('2026-11-16',VERSION);
  }
 }
})();

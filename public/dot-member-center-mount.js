'use strict';
// The embedded Center has its own ephemeral access-key form; dashboard keys are never copied into URLs.
(() => {
 for(const panel of document.querySelectorAll('details[data-member-center]')){
  const role=panel.dataset.memberCenter;
  const dashboard=panel.parentElement;
  if(!['customer','contractor','professional'].includes(role))continue;
  function paint(){
   const frame=panel.querySelector('iframe');
   if(!panel.open||dashboard.hidden){
    frame?.remove();
    if(dashboard.hidden)panel.open=false;
    return;
   }
   if(frame)return;
   const view=document.createElement('iframe');
   view.src='/membership-credits.html?role='+role;
   view.title='Membership & Credits Center';
   view.referrerPolicy='no-referrer';
   view.setAttribute('sandbox','allow-same-origin allow-scripts allow-forms allow-downloads');
   view.style.cssText='width:100%;max-width:100%;height:640px;display:block;border:1px solid #ccd8e6;border-radius:10px';
   panel.append(view);
  }
  panel.addEventListener('toggle',paint);
  new MutationObserver(paint).observe(dashboard,{attributes:true,attributeFilter:['hidden']});
  paint();
 }
})();

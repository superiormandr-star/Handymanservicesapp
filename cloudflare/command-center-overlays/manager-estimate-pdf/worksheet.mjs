import {downloadEstimatePdf} from './pdf.mjs';
const $=id=>document.getElementById(id);
const rows=[];
const money=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
function node(tag,host,text=''){const el=document.createElement(tag);el.textContent=text;host.append(el);return el;}
function field(host,title,options){const el=node('input',node('label',host,title));Object.assign(el,options);return el;}
function add(initial='Labor'){
 if(rows.length>=30)return;
 const set=node('fieldset',$('lines'));node('legend',set,'Cost item');
 const name=field(set,'Work or material',{value:initial,required:true,maxLength:100});
 const grid=node('div',set);grid.className='grid';
 const quantity=field(grid,'Quantity',{type:'number',step:'any',min:'0.0001',max:'1000000',required:true,value:'1'});
 const unit=field(grid,'Unit',{maxlength:25,placeholder:'hours, yards, lot'});
 const rate=field(grid,'Unit price ($)',{type:'number',step:'0.01',min:'0',max:'100000',placeholder:'Leave blank if unknown'});
 const row={name,quantity,unit,rate,set};rows.push(row);
 const remove=node('button',set,'Remove item');remove.type='button';remove.onclick=()=>{if(rows.length<=1)return;rows.splice(rows.indexOf(row),1);set.remove();show();};
 show();
}
function totals(){
 let cents=0,missing=0;
 const lines=rows.map(({name,quantity,unit,rate})=>{
   const label=name.value.trim(),q=Number(quantity.value),u=unit.value.trim(),r=rate.value;
   if(!r||!Number.isFinite(q)||q<=0){missing++;return label+' | '+q+' '+u+' | price needed';}
   const value=Math.round(q*Math.round(Number(r)*100));cents+=value;
   return label+' | '+q+' '+u+' x '+money.format(Number(r))+' = '+money.format(value/100);
 });
 return {cents,missing,lines};
}
function show(){const {cents,missing}=totals();$('total').textContent=money.format(cents/100)+(missing?' partial subtotal · '+missing+' item(s) still need rates.':' draft subtotal.');}
$('add').onclick=()=>add('');
$('estimate').addEventListener('input',show);
$('estimate').addEventListener('submit',e=>{
 e.preventDefault();
 const {cents,missing,lines}=totals();
 downloadEstimatePdf({title:$('job').value,scope:$('scope').value,answer:lines.join('\n')+'\n\n'+(missing?'Partial subtotal: ':'Draft subtotal: ')+money.format(cents/100)+(missing?'\nItems awaiting price: '+missing: '')+($('notes').value?'\n\nNotes: '+$('notes').value:'')});
});
add('Labor');add('Materials');add('Equipment');
(async()=>{
 try{
   if(!navigator.serviceWorker)throw Error();
   await navigator.serviceWorker.register('/estimate-offline/sw.js',{scope:'/estimate-offline/'});
   await navigator.serviceWorker.ready;
   $('offline-ready').textContent='Ready offline on this browser. Bookmark this page or add it to your Home screen.';
 }catch{$('offline-ready').textContent='Keep this page open to work without service. This browser could not save it for offline reopening.';}
})();

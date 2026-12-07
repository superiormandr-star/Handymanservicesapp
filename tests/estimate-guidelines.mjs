import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
const code=source.slice(source.indexOf('function renderPrivateEstimateCards('),source.indexOf('async function showPrivateJob('));
const escapeHtml=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cards=vm.runInNewContext(code+'\nrenderPrivateEstimateCards',{escapeHtml,Intl});
const bids=Array.from({length:3},(_,i)=>({id:'id'+i,professional:{name:'Test Professional '+(i+1),city:'<test>'},amount:600+i,scope:'Paint and patch.'}));

test('all three open customer estimates include the same feedback guidance before Select',()=>{
 const html=cards({bids,status:'open'});
 const parts=html.match(/<article class="customer-bid-card">[\s\S]*?<\/article>/g);
 assert.equal(parts.length,3);
 for(const card of parts){
  assert.match(card,/Customers and professionals are welcome to share positive or negative feedback/);
  assert.match(card,/href="\/standards\.html"/);
  assert.ok(card.indexOf('estimate-guidelines')<card.indexOf('data-select-private-bid'));
  assert.match(card,/&lt;test&gt;/);
 }
});

test('guidance remains visible after selection and does not create actions or fake estimates',()=>{
 const selected=cards({bids,status:'selected'});
 assert.equal([...selected.matchAll(/class="estimate-guidelines"/g)].length,3);
 assert.doesNotMatch(selected,/data-select-private-bid|data-decline-bid/);
 const empty=cards({bids:[],status:'open'});
 assert.match(empty,/No verified estimates yet/);
 assert.doesNotMatch(empty,/estimate-guidelines/);
});

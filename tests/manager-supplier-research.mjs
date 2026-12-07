import test from 'node:test';
import assert from 'node:assert/strict';
import {matchesSupplierPricing,researchSupplierPrices} from '../cloudflare/manager-supplier-research.mjs';

const html=s=>new Response(s,{headers:{'content-type':'text/html'}});
const gravel='<tr><td><a href="/p/crusher-run--471.asp">Crusher Run (2 inch minus)</a></td><td>from $ <strong>44.92</strong> per ton</td></tr>';
const road='<h1>Road base in Fontana</h1><p>From <!-- -->$39 / Yard</p><p>Class II road base.</p></section>';
const concrete='Price per cubic yard<span class="pl-types-name">3000 PSI 1&quot; RK 50/50 MIX</span><span class="pl-types-price">$127.05</span>';
test('public material prices are read from configured sources without sharing the prompt',async()=>{
  let calls=0;
  const r=await researchSupplierPrices('Compare road base prices in Fontana',{now:new Date('2026-12-07T18:00:00Z'),transport:async(url,opts)=>{
    assert.ok(!url.includes('Compare'));
    assert.equal(opts.redirect,'error');calls++;
    return html(url.includes('gravelshop.com')?gravel:road);
  }});
  assert.equal(calls,2);
  assert.match(r.reply,/\$44\.92\/ton/);
  assert.match(r.reply,/\$39\.00\/cu yd/);
  assert.match(r.reply,/not delivered quotes/);
});
test('concrete pricing is separated from road base and never presented as delivered',async()=>{
  const r=await researchSupplierPrices('Find ready-mix concrete prices for 3000 PSI',{transport:async(url)=>{
    assert.equal(new URL(url).hostname,'supreme-concrete.com');
    return html(concrete);
  }});
  assert.match(r.reply,/\$127\.05\/cu yd/);
  assert.match(r.reply,/not a delivered Fontana quote/);
  assert.equal(matchesSupplierPricing('Find ready-mix concrete prices'),true);
  assert.equal(matchesSupplierPricing('How many yards do I need for a slab?'),false);
});
test('unsupported and blocked sources never invent prices',async()=>{
  const blocked=await researchSupplierPrices('Compare road base prices in Fontana',{transport:async()=>new Response('Forbidden',{status:403})});
  assert.match(blocked.reply,/couldn’t verify/);
  assert.doesNotMatch(blocked.reply,/\$\d/);
  const unsupported=await researchSupplierPrices('Check asphalt pricing',{transport:async()=>{assert.fail('unexpected fetch');}});
  assert.match(unsupported.reply,/don’t have a verified/);
});

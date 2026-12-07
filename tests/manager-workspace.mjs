import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeBidPdf, estimatePdf } from '../cloudflare/manager-documents.mjs';
import { calculateEstimate, quantity } from '../cloudflare/manager-estimating.mjs';
import { leadFromMessage } from '../cloudflare/manager-leads.mjs';

test('Manager uses explicit dimensions and deterministic waste, coverage and bulk conversions',()=>{
  assert.equal(quantity({method:'volume',area:810,depth:4}).quantity,10);
  assert.equal(quantity({method:'weight',volume:2,density:150}).quantity,4.05);
  assert.equal(quantity({method:'lumber',count:6,length:8,width:6,depth:2}).quantity,48);
  assert.equal(quantity({method:'coverage',area:400,coats:2,coverage:200,waste:25}).orderQuantity,5);
  assert.throws(()=>quantity({method:'coverage',area:400,coats:2,coverage:0}),/greater than zero/);
});

test('Manager generates an estimate PDF and extracts excerpts for review',async()=>{
  const draft = {trade:'Concrete and demolition',title:'Bid package',scope:'Bid deadline: May 7 at 2 PM. Bid bond and prevailing wage apply.',
    paymentTerms:'On completion',completion:'Two days',contractor:'Fixture Contractor',customer:'Fixture Owner',margin:20,tax:10,overhead:10,contingency:10,
    lines:[{type:'labor',name:'Crew',quantity:16,unitPrice:25,crew:2},{type:'material',name:'Mix',unit:'yd',quantity:4,waste:10,unitPrice:100,taxable:true}]};
  const small=calculateEstimate(draft,'small-business');
  const premium=calculateEstimate(draft,'premium');
  assert.equal(small.totalCents,131450);
  assert.equal(small.lines,undefined);
  assert.equal(premium.lines.length,2);
  const halfCent = calculateEstimate({...draft,margin:0,tax:0,overhead:0,contingency:0,
    lines:[{type:'material',name:'Mix',unit:'yd',quantity:1.005,unitPrice:1}]},'premium');
  assert.equal(halfCent.totalCents,101);
  const pdf=await estimatePdf(small,1);
  const review=await analyzeBidPdf(pdf);
  assert.equal(review.pages,1);
  assert.equal(review.findings.deadlines[0].page,1);
  assert.equal(review.findings.bondsAndInsurance[0].page,1);
  assert.equal(review.reviewRequired,true);
});

test('Manager separates factual lead fields supplied by the owner',()=>{
  const lead=leadFromMessage('Save lead name: Example Contractor; location: Fontana; job: Concrete; source: Referral');
  assert.equal(lead.name,'Example Contractor');
  assert.equal(lead.location,'Fontana');
  assert.equal(lead.description,'Concrete');
  assert.equal(lead.source,'Referral');
  assert.equal(leadFromMessage('Tell me about the last lead'),null);
});

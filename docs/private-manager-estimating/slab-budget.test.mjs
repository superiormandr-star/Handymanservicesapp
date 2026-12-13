import {test} from 'node:test';
import assert from 'node:assert/strict';
import {slabBudget} from './candidate/owner-slab-budget.mjs';
import {ownerAdvice} from './candidate/owner-advice.mjs';
const prompt='Give me an estimate on a 40 foot by 30 foot at four inches thick of concrete.';
test('Exact slab language gives quantities, project assumptions and equipment without prices',async()=>{
 const reply=(await ownerAdvice(prompt)).reply;
 assert.match(reply,/1,200 sq ft · 14\.81 yd³ before waste · 15\.75 yd³/);
 assert.match(reply,/32 person-hours/);assert.match(reply,/plate compactor/);
 assert.match(reply,/I need delivered concrete/);
});
test('Supplied per-unit prices, not placeholders, produce checked direct subtotal',()=>{
 const {reply}=slabBudget(prompt.replace('four','4')+' Concrete $170/yd, labor $60/person-hour, equipment $400 total.');
 assert.match(reply,/\$4,997\.50 draft direct subtotal/);
});
test('Plain quantity-only answer stays separate and unsupported structural scopes warn',async()=>{
 assert.match((await ownerAdvice('How much concrete for a 40 ft by 30 ft slab 4 inches thick?')).reply,/14\.81 cu yd/);
 assert.match(slabBudget(prompt.replace('four','4')+' Structural footings too.').reply,/separate takeoff/);
 assert.match(slabBudget('Estimate a 40 ft by 30 ft concrete slab').reply,/How thick/);
});

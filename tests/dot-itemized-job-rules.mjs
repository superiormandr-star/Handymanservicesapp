import test from 'node:test';
import assert from 'node:assert/strict';
import {ITEMIZED_JOB_CODES,itemizedDimensions,itemizedRateCard,measureItemized} from '../cloudflare/dot-itemized-job-rules.mjs';
const home='home-remodel',commercial='commercial-building';
const now=Date.parse('2026-12-11T00:00:00Z');
const env=(variable,card)=>({[variable]:JSON.stringify(card)});
const fixture={version:'test-card',validThrough:'2027-01-01',items:{
 'flooring-install':{laborCents:[101,201],materialCents:[50,100]},
 'cabinet-install':{laborCents:[200,400],materialCents:[500,600]},
}};
test('approved synthetic rates and precise quantities price only whitelisted lines',()=>{
 const dimensions=itemizedDimensions({itemizedKind:home,itemizedCode1:'flooring-install',itemizedQuantity1:'1.25',
  itemizedCode2:'cabinet-install',itemizedQuantity2:'2',price:1});
 const rates=itemizedRateCard(env('DOT_HOME_REMODEL_RATES',fixture),home,now);
 assert.deepEqual(measureItemized(dimensions,rates,'professional'),{lineCount:2,rateVersion:'test-card',laborCents:789,lowerCents:1588,upperCents:2377});
 assert.deepEqual(measureItemized(dimensions,rates,'customer'),{lineCount:2,rateVersion:'test-card',laborCents:789,lowerCents:526,upperCents:1052});
 assert.equal(measureItemized(dimensions,rates,'none').reason,'materials-unclear');
});
test('unsupported scopes, duplicate items, fractional each and partial lines hold',()=>{
 assert.equal(itemizedDimensions({itemizedKind:'whole-building'}),null);
 for(const data of [
  {itemizedCode1:'structural-steel',itemizedQuantity1:1},
  {itemizedCode1:'cabinet-install',itemizedQuantity1:'1.5'},
  {itemizedCode1:'cabinet-install',itemizedQuantity1:1,itemizedCode2:'cabinet-install',itemizedQuantity2:2},
  {itemizedQuantity1:2},{itemizedCode1:'cabinet-install'},
 ])assert.equal(itemizedDimensions({itemizedKind:home,...data}).lines,null);
 assert.equal(ITEMIZED_JOB_CODES[commercial]['ceiling-tile-replace'].unit,'sq ft');
 assert.equal(itemizedDimensions({itemizedKind:commercial,itemizedCode1:'cabinet-install',itemizedQuantity1:1}).lines,null);
});
test('missing, partial, expired, invalid, and wrong-division rate cards do not price',()=>{
 const d=itemizedDimensions({itemizedKind:home,itemizedCode1:'baseboard-install',itemizedQuantity1:5});
 const good=env('DOT_HOME_REMODEL_RATES',fixture);
 assert.equal(measureItemized(d,itemizedRateCard(good,home,now),'professional').reason,'approved-rates-missing');
 assert.equal(itemizedRateCard(good,commercial,now),null);
 assert.equal(itemizedRateCard(good,home,Date.parse('2027-01-02')),null);
 for(const card of [
  {...fixture,validThrough:'2027-02-30'},
  {...fixture,items:{unknown:{laborCents:[1,2],materialCents:[0,0]}}},
  {...fixture,items:{'baseboard-install':{laborCents:[2,1],materialCents:[0,0]}}},
 ])assert.equal(itemizedRateCard(env('DOT_HOME_REMODEL_RATES',card),home,now),null);
});

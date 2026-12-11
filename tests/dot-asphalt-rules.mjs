import assert from 'node:assert/strict';
import {test} from 'node:test';
import {asphaltDimensions,asphaltRateCard,measureAsphalt} from '../cloudflare/dot-asphalt-rules.mjs';

const now=Date.parse('2026-12-11T04:40:00Z');
const raw={asphaltSimple:'on',asphaltLength:'40',asphaltWidth:'30',asphaltDepth:'3',asphaltRemoval:'no'};
const fixture={version:'owner-test-1',validThrough:'2026-12-11',densityLbPerCuFt:145,
 laborCentsPerSqFt:[150,200],materialCentsPerTon:[9000,11000],removalCentsPerSqFt:[50,75]};
const card=(changes={},when=now)=>asphaltRateCard({DOT_ASPHALT_RATES:JSON.stringify({...fixture,...changes})},when);

test('estimate checks approved asphalt quantities and prices without rounding the input to pricing down',()=>{
 const dims=asphaltDimensions(raw);
 assert.deepEqual(dims,{length:40,width:30,inches:3,removal:false});
 assert.deepEqual(measureAsphalt(dims,card(),'professional'),{sqFt:1200,cubicYards:11.11,tons:21.75,
  rateVersion:'owner-test-1',laborCents:210000,lowerCents:375750,upperCents:479250});
});
test('field rates and missing removal never create an approved price',()=>{
 const dims=asphaltDimensions({...raw,asphaltRemoval:'yes',densityLbPerCuFt:145,materialCentsPerTon:[1,1]});
 assert.deepEqual(measureAsphalt(dims,null,'professional'),{sqFt:1200,cubicYards:11.11,reason:'approved-rates-missing'});
 assert.deepEqual(measureAsphalt(dims,card({removalCentsPerSqFt:undefined}),'professional'),{sqFt:1200,cubicYards:11.11,tons:21.75,reason:'approved-rates-missing'});
 const result=measureAsphalt(dims,card(),'customer');
 assert.equal(result.lowerCents,240000);assert.equal(result.upperCents,330000);
 assert.equal(measureAsphalt(dims,card(),'none').reason,'materials-unclear');
});
test('only an active rate card with real dates, approved density and ordered positive integer rates is used',()=>{
 assert.equal(card({},Date.parse('2026-12-12T00:00:00Z')),null);
 for(const invalid of [{validThrough:'2027-02-31'},{densityLbPerCuFt:undefined},{densityLbPerCuFt:'145'},{densityLbPerCuFt:1000},
  {laborCentsPerSqFt:[200,150]},{materialCentsPerTon:[0,1]},{removalCentsPerSqFt:[5.5,6]},{version:'not approved?'}])assert.equal(card(invalid),null);
 assert.equal(asphaltRateCard({DOT_ASPHALT_RATES:'broken'},now),null);
});
test('unconfirmed and out-of-scope asphalt jobs do not route',()=>{
 assert.equal(asphaltDimensions({...raw,asphaltSimple:'off'}),null);
 for(const bad of [{asphaltLength:'1e2'},{asphaltWidth:'40ft'},{asphaltDepth:'0.25'},{asphaltRemoval:''}])
  assert.equal(measureAsphalt(asphaltDimensions({...raw,...bad}),card(),'professional').reason,'dimensions-missing');
 assert.equal(measureAsphalt(asphaltDimensions({...raw,asphaltLength:'1000',asphaltWidth:'1000'}),card(),'professional').reason,'outside-simple-asphalt');
});

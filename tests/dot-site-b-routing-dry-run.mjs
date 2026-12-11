import assert from 'node:assert/strict';
import {test} from 'node:test';
import {previewSiteBRoutineRoute as preview} from '../cloudflare/dot-site-b-routing-dry-run.mjs';
const good={industry:'construction',assessment:{decision:'paid',laborCents:500000,projectCents:3500000,
 complexity:'complex',materialsSource:'professional'},
 estimateFormat:'standard',lowerCents:3000000,upperCents:3900000,screeningFlags:[],
 scopeSupported:true,measurementsSupported:true,valuationSupported:true,customerMembershipVerified:true,
 summaryPrivacyChecked:true,customerVisibilityAuthorized:true};
test('one exact Site B board follows both scope and ceiling',()=>{
 assert.equal(preview(good).boardKey,'contractor-contractor1');
 assert.equal(preview({...good,estimateFormat:'semi-complex'}).boardKey,'contractor-contractor2');
 assert.equal(preview({...good,estimateFormat:'detailed-itemized'}).boardKey,'contractor-contractor3');
 assert.equal(preview({...good,lowerCents:4000000,upperCents:4000000,
  assessment:{...good.assessment,projectCents:4000000}}).boardKey,'contractor-contractor1');
});
test('straddling a plan ceiling, unknown complexity and above-cap work hold',()=>{
 for(const fields of [{upperCents:4000001},{estimateFormat:'unknown'},{upperCents:50000001},{lowerCents:3500001},{lowerCents:100000}])
  assert.equal(preview({...good,...fields}).decision,'hold');
});
test('an incomplete evidence record, split-job flags, missing payment or unreviewed disclosure does not route',()=>{
 for(const fields of [{scopeSupported:false},{measurementsSupported:false},{valuationSupported:false},
 {screeningFlags:undefined},{screeningFlags:['possible_split']},{customerMembershipVerified:false},
 {summaryPrivacyChecked:false},{customerVisibilityAuthorized:false}])
  assert.equal(preview({...good,...fields}).decision,'hold');
});
test('handyman work, Bids and Automotive cannot fall through into Site B',()=>{
 for(const industry of ['bids','automotive'])assert.equal(preview({...good,industry}).decision,'hold');
 assert.equal(preview({...good,lowerCents:40000,upperCents:60000,assessment:{decision:'paid',laborCents:30000,projectCents:55000,complexity:'basic',materialsSource:'none'}}).reason,'price-range-spans-tracks');
 assert.equal(preview({...good,assessment:{decision:'free',laborCents:20000,projectCents:20000,
  complexity:'basic',materialsSource:'none'}}).reason,'site-a-needs-separate-policy');
});

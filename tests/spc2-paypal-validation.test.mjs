import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../cloudflare/worker.mjs',import.meta.url),'utf8');
const catalog=source.slice(source.indexOf('const spc2Plans='),source.indexOf('const spc2Clean='));
const validators=source.slice(source.indexOf('function spc2SubscriptionPaid('),source.indexOf('async function spc2CreateSubscriptionCheckout'));
const {plans,paid,terms}=vm.runInNewContext(catalog+validators+';({plans:spc2Plans,paid:spc2SubscriptionPaid,terms:spc2PlanTermsMatch})');
test('14 distinct plans',()=>{assert.equal(Object.keys(plans).length,14);assert.equal(new Set(Object.values(plans).map(p=>p.planId)).size,14)});
for(const [key,p] of Object.entries(plans)){
 const fixture=()=>({status:'ACTIVE',plan_id:p.planId,billing_info:{last_payment:{amount:{currency_code:'USD',value:p.amount},time:new Date(Date.now()-1000).toISOString()},next_billing_time:new Date(Date.now()+86400000).toISOString(),outstanding_balance:{value:'0'},failed_payments_count:0}});
 test(key+' accepts verified payment',()=>assert.equal(paid(fixture(),p),true));
 test(key+' rejects unpaid or mismatched payment',()=>{for(const mutate of [s=>s.status='CANCELLED',s=>s.status='SUSPENDED',s=>s.plan_id='wrong',s=>s.billing_info.last_payment.amount.value='0',s=>s.billing_info.last_payment.amount.currency_code='EUR',s=>s.billing_info.failed_payments_count=1,s=>s.billing_info.outstanding_balance.value='1',s=>s.billing_info.next_billing_time='2000-01-01',s=>s.plan_overridden=true]){const s=fixture();mutate(s);assert.equal(paid(s,p),false)}});
 test(key+' validates monthly plan terms',()=>{const l={id:p.planId,status:'ACTIVE',billing_cycles:[{tenure_type:'REGULAR',total_cycles:0,frequency:{interval_unit:'MONTH',interval_count:1},pricing_scheme:{fixed_price:{currency_code:'USD',value:p.amount}}}]};assert.equal(terms(l,p),true);l.billing_cycles[0].frequency.interval_count=2;assert.equal(terms(l,p),false)});
}

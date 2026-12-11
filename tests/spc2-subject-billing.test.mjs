import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
 enrollBillingSubject, bindCreatedSubjectSubscription, lookupSubjectSubscription,
} from '../cloudflare/spc2-subject-billing.mjs';

const now=1_800_000_000_000;
const seconds=now/1000;
const cust='customer-membership', one='contractor-contractor1', two='contractor-contractor2', three='contractor-contractor3';
const alexKey='ac'.repeat(32), samKey='bc'.repeat(32), proKey='cd'.repeat(32), anotherProKey='ef'.repeat(32);
const testPlan='P-SYNTHETICPLAN';
const hash=key=>createHash('sha256').update(key).digest('hex');
const url='https://billing.fixture.test';
function setup(t){
 const conn=new DatabaseSync(':memory:');
 t.after(()=>conn.close());
 conn.exec('PRAGMA foreign_keys=ON');
 for(const name of ['schema','membership-schema','dot-customer','dot-contractor','spc2-subject-billing']){
  conn.exec(readFileSync(new URL(`../cloudflare/${name}.sql`,import.meta.url),'utf8'));
 }
 const DB={prepare(sql){return {bind(...args){return {
  first:async()=>conn.prepare(sql).get(...args),
  run:async()=>{const r=conn.prepare(sql).run(...args);return {meta:{changes:r.changes}};},
 };}};}};
 const alex=crypto.randomUUID(), sam=crypto.randomUUID(), pro=crypto.randomUUID(), anotherPro=crypto.randomUUID();
 for(const [id,key] of [[alex,alexKey],[sam,samKey]]) conn.prepare("INSERT INTO spc2_customer_accounts VALUES(?, 'Synthetic name',?,'2026-01-01')").run(id,hash(key));
 for(const [id,key] of [[pro,proKey],[anotherPro,anotherProKey]]) conn.prepare(`INSERT INTO dot_contractor_profiles
 (id,key_hash,business,email,license_no,review_state,license_until,license_scopes,created_at)
 VALUES (?,?,'Synthetic shop','same@fixture.test','000000','approved',?,'["B"]',?)`).run(id,hash(key),seconds+3000,seconds);
 const enroll=(packageKey,headers={},method='POST')=>enrollBillingSubject({
  request:new Request(url+'/fixture',{method,headers:{origin:url,...headers}}),env:{DB},packageKey,now});
 const customer=async(key=alexKey)=>(await enroll(cust,{'x-customer-account':key})).enrollment;
 const contractor=async(p=one,key=proKey)=>(await enroll(p,{'x-contractor-key':key})).enrollment;
 const bind=(enrollment,id='I-SUBSYNTHETIC',overrides={})=>bindCreatedSubjectSubscription({
  db:DB,enrollment,now,expectedPlanId:testPlan,
  providerSubscription:{id,plan_id:testPlan,custom_id:enrollment.id,...overrides},
 });
 const lookup=(enrollment,id='I-SUBSYNTHETIC',overrides={})=>lookupSubjectSubscription({
  db:DB,subscriptionId:id,customId:enrollment.id,packageKey:enrollment.packageKey,planId:testPlan,...overrides,
 });
 return {conn,enroll,customer,contractor,bind,lookup,alex,sam,pro,anotherPro};
}

test('customer enrollment comes from exact private account and is idempotent',async t=>{
 const f=setup(t), [a,b,c]=await Promise.all([f.customer(),f.customer(),f.customer(samKey)]);
 assert.deepEqual(a,b);
 assert.equal(a.subjectRole,'customer');
 assert.equal(a.subjectId,f.alex);
 assert.equal(c.subjectId,f.sam);
 assert.notEqual(a.membershipId,c.membershipId);
 assert.equal(f.conn.prepare('SELECT COUNT(*) n FROM spc2_subject_billing_subscriptions').get().n,0);
});
test('only same-origin POST with the matching role credential can enroll',async t=>{
 const f=setup(t);
 assert.equal((await f.enroll(cust,{'x-customer-key':alexKey})).status,401);
 assert.equal((await f.enroll(cust,{'x-customer-account':proKey})).status,401);
 assert.equal((await f.enroll(one,{'x-contractor-key':alexKey})).status,401);
 assert.equal((await f.enroll(cust,{'x-customer-account':alexKey,origin:'https://other.fixture.test'})).status,403);
 assert.equal((await f.enroll(cust,{'x-customer-account':alexKey},'GET')).status,403);
});
test('missing enrollment authorities and improvised packages stay closed',async t=>{
 const f=setup(t);
 for(const p of ['bids-monitor','bids-managed','bids-executive','business-management-premium','automotive-professional','constructor','contractor1']){
  assert.equal((await f.enroll(p,{'x-contractor-key':proKey})).code,'enrollment_authority_unavailable');
 }
});
test('contractor approval, current license and scopes required at enrollment and binding',async t=>{
 const f=setup(t);
 const change=f.conn.prepare('UPDATE dot_contractor_profiles SET review_state=?,license_until=?,license_scopes=? WHERE id=?');
 for(const [state,until,scopes] of [['pending',seconds+10,'["B"]'],['rejected',seconds+10,'["B"]'],['approved',seconds,'["B"]'],['approved',seconds+10,'[]'],['approved',seconds+10,'not JSON']]){
  change.run(state,until,scopes,f.pro);
  assert.equal((await f.enroll(one,{'x-contractor-key':proKey})).status,403);
 }
 change.run('approved',seconds+10,'["B"]',f.pro);
 const e=await f.contractor();
 assert.equal(e.subjectRole,'contractor');
 change.run('rejected',seconds+10,'["B"]',f.pro);
 assert.equal(await f.bind(e),null);
});
test('independent higher tiers are allowed, while adding new lower tiers is not',async t=>{
 const f=setup(t);
 const first=await f.contractor(one);
 await f.bind(first,'I-FIRSTSYNTH');
 const third=await f.contractor(three);
 assert.ok(await f.bind(third,'I-THIRDSYNTH'));
 assert.equal((await f.enroll(two,{'x-contractor-key':proKey})).status,403);
 assert.deepEqual(await f.contractor(one),first);
 const otherLower=await f.contractor(one,anotherProKey);
 const otherHigher=await f.contractor(three,anotherProKey);
 assert.ok(await f.bind(otherHigher,'I-OTHERTHIRD'));
 assert.equal(await f.bind(otherLower,'I-OTHERFIRST'),null,'stale lower enrollment cannot become a binding after adding higher');
});
test('a verified-looking event cannot assert unowned, wrong-package, wrong-plan or replayed ownership',async t=>{
 const f=setup(t), a=await f.customer(), b=await f.customer(samKey), c=await f.contractor();
 assert.equal(await f.lookup(a),null);
 assert.equal(await f.bind(a,'I-SUBSYNTHETIC',{custom_id:b.id}),null);
 assert.equal(await f.bind(a,'I-SUBSYNTHETIC',{plan_id:'P-OTHERSYNTH'}),null);
 assert.equal(await f.bind({...a,subjectId:b.subjectId}),null);
 const link=await f.bind(a);
 assert.equal(link.subjectId,a.subjectId);
 assert.deepEqual(await f.bind(a),link);
 assert.equal(await f.bind(a,'I-REPLACEMENT'),null);
 assert.equal(await f.bind(b),null);
 assert.equal(await f.bind(c),null);
 assert.equal(await f.lookup(b),null);
 assert.equal(await f.lookup(a,'I-SUBSYNTHETIC',{packageKey:one}),null);
 assert.equal(await f.lookup(a,'I-SUBSYNTHETIC',{planId:'P-OTHERSYNTH'}),null);
 assert.deepEqual(await f.lookup(a),link);
});
test('map is immutable and denies overlap with legacy professional ownership',async t=>{
 const f=setup(t), a=await f.customer();
 const app=f.conn.prepare(`INSERT INTO spc2_applications
 (id,business,email,city,industry,tier,services_json,coverage_mode,coverage_json,paypal_subscription_id)
 VALUES (?,'Synthetic','same@fixture.test','Fontana','automotive','elite','[]','cities','{}',?)`);
 app.run(crypto.randomUUID(),'I-LEGACYOWNED');
 await assert.rejects(f.bind(a,'I-LEGACYOWNED'),/Already assigned/);
 assert.ok(await f.bind(a));
 assert.throws(()=>f.conn.prepare("UPDATE spc2_subject_billing_enrollments SET subject_id=? WHERE id=?").run(f.sam,a.id),/immu/);
 assert.throws(()=>f.conn.prepare("UPDATE spc2_subject_billing_subscriptions SET plan_id=? WHERE enrollment_id=?").run('P-OTHERSYNTH',a.id),/immu/);
 app.run(crypto.randomUUID(),'I-SUBSYNTHETIC');
 assert.equal(await f.lookup(a),null,'late legacy collision stops new webhook resolution');
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {claimSubjectResubscription as claim,reserveSubjectResubscriptionDispatch as reserve,bindSubjectResubscription as link,lookupSubjectGeneration as lookup,currentSubjectGenerationPredicate} from '../cloudflare/spc2-subject-renewal.mjs';
const now=1800000001000, sec=Math.floor(now/1000), customer='customer-membership', contractor='contractor-contractor1';
const key='a1'.repeat(32), plan='P-SYNTHETIC', url='https://fixture.test';
const proofHash=createHash('sha256').update(key).digest('hex');
function fixture(t,{role='customer',packageKey=role==='customer'?customer:contractor}={}){
 const d=new DatabaseSync(':memory:'); t.after(()=>d.close()); d.exec('PRAGMA foreign_keys=ON');
 for(const f of ['schema','membership-schema','dot-customer','dot-customer-entitlements','dot-contractor','dot-membership-center','spc2-billing-bindings','spc2-subject-billing','spc2-subject-renewal']) d.exec(readFileSync('cloudflare/'+f+'.sql','utf8'));
 const DB={prepare(q){return {bind(...v){return {first:async()=>d.prepare(q).get(...v)??null,run:async()=>({meta:d.prepare(q).run(...v)})}}}}};
 const owner=crypto.randomUUID(), mid=crypto.randomUUID(), aid=crypto.randomUUID(), oid='I-ORIGINAL';
 if(role==='customer')d.prepare("INSERT INTO spc2_customer_accounts VALUES(?,'Fixture',?,'active')").run(owner,proofHash);
 else d.prepare("INSERT INTO dot_contractor_profiles(id,key_hash,business,email,license_no,review_state,license_until,license_scopes,created_at) VALUES(?,?,'Fixture','email@fixture.test','0','approved',?,'[\"B\"]',1)").run(owner,proofHash,sec+1000);
 d.prepare('INSERT INTO spc2_subject_billing_enrollments VALUES(?,?,?,?,?,?)').run(aid,mid,role,owner,packageKey,now-10000);
 d.prepare('INSERT INTO spc2_subject_billing_subscriptions VALUES(?,?,?,?)').run(oid,aid,plan,now-5000);
 d.prepare("INSERT INTO dot_member_subscriptions(id,subject_role,subject_id,package_key,package_label,monthly_cents,status,paid_through_at,verified_at,credit_mode) VALUES(?,?,?,?,'Fixture',999,'canceled',?,?,'none')").run(mid,role,owner,packageKey,sec-1,sec-8);
 d.prepare("INSERT INTO spc2_billing_event_cursors(subscription_id,event_id,provider_event_at,reversal_hold) VALUES(?,'evt',?,0)").run(oid,now-8000);
 const previous={subscriptionId:oid,customId:aid,planId:plan,status:'CANCELLED',fetchedAt:now};
 const input=({prior=previous,method='POST',origin=url,k=key,p=packageKey}={})=>({
 request:new Request(url+'/fixture',{method,headers:{origin,[role==='customer'?'x-customer-account':'x-contractor-key']:k}}),
 env:{DB},packageKey:p,previous:prior,now});
 const make=(c,id='I-REPLACEMENT',override={})=>({db:DB,claim:c,now,created:{id,custom_id:c.id,plan_id:c.planId,...override}});
 const g=(subId,customId)=>lookup({db:DB,subscriptionId:subId,customId,packageKey,planId:plan});
 return {d,DB,owner,mid,aid,oid,packageKey,previous,input,make,g};
}
test('same authenticated role/package and exact fresh terminal proof required',async t=>{
 const f=fixture(t);
 for(const opts of [{method:'GET'},{k:'b2'.repeat(32)},{origin:'https://evil.test'},{p:contractor},
  {prior:{...f.previous,status:'ACTIVE'}},{prior:{...f.previous,customId:crypto.randomUUID()}},
  {prior:{...f.previous,planId:'P-WRONG'}},{prior:{...f.previous,fetchedAt:now-121000}}])assert.equal(await claim(f.input(opts)),null);
 assert.ok(await claim(f.input()));
});
test('unelapsed paid-through and historical paid period each independently block a claim',async t=>{
 const f=fixture(t), up=f.d.prepare('UPDATE dot_member_subscriptions SET paid_through_at=?');
 up.run(sec+1); assert.equal(await claim(f.input()),null);
 up.run(null);
 f.d.prepare("INSERT INTO dot_customer_entitlements VALUES(?,?,?,?,'revoked')").run('spc2-paid:'+f.mid+':'+(sec-20),f.owner,sec-20,sec+1);
 assert.equal(await claim(f.input()),null);
});
test('contractor has to be approved/current under same package',async t=>{
 const f=fixture(t,{role:'contractor'});
 f.d.prepare('UPDATE dot_contractor_profiles SET license_until=?').run(sec);
 assert.equal(await claim(f.input()),null);
 f.d.prepare('UPDATE dot_contractor_profiles SET license_until=?').run(sec+10);
 assert.ok(await claim(f.input()));
});
test('racing claims converge, one dispatch reservation, exact immutable binding',async t=>{
 const f=fixture(t), [a,b]=await Promise.all([claim(f.input()),claim(f.input())]);
 assert.deepEqual(a,b);
 assert.notEqual(a.membershipId,f.mid);
 assert.equal(await link(f.make(a)),null,'direct binding without reservation rejected');
 assert.equal(await reserve({db:f.DB,claim:a,now:now+121000}),false,'old proof no longer reserves');
 const reservations=await Promise.all([a,b].map(c=>reserve({db:f.DB,claim:c,now})));
 assert.equal(reservations.filter(Boolean).length,1);
 assert.equal(await link(f.make(a,'I-REPLACEMENT',{custom_id:f.aid})),null);
 assert.equal(await link(f.make(a,f.oid)),null);
 const result=await link(f.make(a));
 assert.equal(result.subscriptionId,'I-REPLACEMENT');
 assert.equal(result.membershipId,a.membershipId);
 assert.deepEqual(await link(f.make(a)),result);
 assert.equal(await link(f.make(a,'I-SECONDARY')),null);
 assert.equal(f.d.prepare("SELECT subscription_id FROM spc2_subject_billing_subscriptions").get().subscription_id,f.oid);
 assert.equal((await claim(f.input())).replacementSubscriptionId,result.subscriptionId);
 assert.equal(await f.g(f.oid,f.aid),null,'old generation no longer current');
 assert.throws(()=>f.d.exec('DELETE FROM spc2_subject_renewal_links'),/retained/);
 assert.throws(()=>f.d.exec('DELETE FROM spc2_subject_renewal_dispatches'),/retained/);
 assert.throws(()=>f.d.exec('DELETE FROM spc2_subject_renewal_claims'),/retained/);
});
test('held reversal stops initial claim, dispatch, binding and generation lookup',async t=>{
 const f=fixture(t), held=f.d.prepare('UPDATE spc2_billing_event_cursors SET reversal_hold=?');
 held.run(1); assert.equal(await claim(f.input()),null);
 held.run(0); const c=await claim(f.input());
 held.run(1); assert.equal(await reserve({db:f.DB,claim:c,now}),false);
 held.run(0); assert.equal(await reserve({db:f.DB,claim:c,now}),true);
 held.run(1); assert.equal(await link(f.make(c)),null);
 held.run(0); assert.ok(await link(f.make(c)));
 held.run(1); assert.equal(await f.g('I-REPLACEMENT',c.id),null);
});
test('stale historical event cannot mutate the new membership through SQL fence',async t=>{
 const f=fixture(t);
 const c=await claim(f.input()); assert.equal(await reserve({db:f.DB,claim:c,now}),true);
 const next=await link(f.make(c));
 f.d.prepare("INSERT INTO dot_member_subscriptions(id,subject_role,subject_id,package_key,package_label,monthly_cents,status,paid_through_at,verified_at,credit_mode) VALUES(?,?,?,?,'Fixture',999,'active',?,?,'none')").run(next.membershipId,'customer',f.owner,customer,sec+500,sec);
 const fenced=f.d.prepare('UPDATE dot_member_subscriptions SET status=? WHERE id=? AND '+currentSubjectGenerationPredicate);
 assert.equal(fenced.run('suspended',next.membershipId,f.oid,f.aid,customer,plan).changes,0);
 assert.equal(f.d.prepare('SELECT status FROM dot_member_subscriptions WHERE id=?').get(next.membershipId).status,'active');
 assert.equal(fenced.run('past_due',next.membershipId,next.subscriptionId,c.id,customer,plan).changes,1);
});

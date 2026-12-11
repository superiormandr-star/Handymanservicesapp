import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { prepareSubjectEntitlementProjection as prepare } from "../cloudflare/spc2-subject-entitlements.mjs";
import { prepareBillingEventCursor as cursor } from "../cloudflare/spc2-billing-projection.mjs";
const now=1_800_000_001_000, start=now-1_000, end=now+30*86400_000;
const sample=(subjectRole,packageKey)=>({subjectRole,packageKey,subjectId:crypto.randomUUID(),membershipId:crypto.randomUUID()});
const mod=(u)=>u.replace(/[^A-Fa-f0-9]/g,'').toUpperCase();
const charge={periodStartMs:start,periodEndMs:end};
const amount=b=>b.subjectRole==="customer"?999:95000;
function setup(t){
 const db=new DatabaseSync(":memory:");
 t.after(()=>db.close());
 db.exec("PRAGMA foreign_keys=ON");
 for(const f of ["schema","membership-schema","dot-customer","dot-customer-entitlements","dot-contractor","dot-membership-center","spc2-billing-bindings","spc2-subject-entitlements"])
  db.exec(readFileSync("cloudflare/"+f+".sql","utf8"));
 const DB={prepare(sql){return {bind(...args){return {run:()=>db.prepare(sql).run(...args)}}}}};
 const attach=b=>b.subjectRole==="customer"
 ?db.prepare("INSERT INTO spc2_customer_accounts VALUES(?,'Synthetic',?,'2026-12-10')").run(b.subjectId,b.subjectId)
 :db.prepare("INSERT INTO dot_contractor_profiles(id,key_hash,business,email,license_no,created_at) VALUES(?,?,'Synthetic','nobody@fixture.test','000000',1)").run(b.subjectId,b.subjectId);
 const events=(b,{status="active",cycle=charge,paidThroughAt=end,at=now,eventAt=now,id=crypto.randomUUID(),reversal=false,providerEventType,after=[]}={})=>{
  const subscriptionId="I-"+mod(b.membershipId);
  const log=DB.prepare("INSERT OR IGNORE INTO spc2_membership_webhook_events VALUES(?,?,?,?)").bind(id,subscriptionId,status,new Date(at).toISOString());
  const commands=[log,cursor(DB,{subscriptionId,eventId:id,eventAt,isReversal:reversal,eventType:providerEventType}),...prepare(DB,{
    binding:b,verified:{status,verifiedAt:at,monthlyCents:amount(b),nextBillingAt:paidThroughAt,paidThroughAt},cycle,
  }),...after];
  db.exec("BEGIN");
  try{const r=commands.map(s=>s.run());db.exec("COMMIT");return r}
  catch(e){db.exec("ROLLBACK");throw e}
 };
 const get=(sql,...args)=>db.prepare(sql).get(...args);
 return {db,DB,attach,events,get};
}
test("Customer uses one canonical membership and exact second-based paid window",t=>{
 const f=setup(t), b=sample("customer","customer-membership");
 f.attach(b);
 f.events(b,{cycle:null,status:"pending",paidThroughAt:null});
 assert.equal(f.get("SELECT COUNT(*) AS n FROM dot_customer_entitlements").n,0);
 f.events(b,{at:now+2000,eventAt:now+2000}); 
 const ent=f.get("SELECT * FROM dot_customer_entitlements WHERE customer_id=?",b.subjectId);
 assert.equal(ent.period_start,start/1000);
 assert.equal(ent.period_end,end/1000);
 assert.equal(ent.status,"active");
 const s=f.get("SELECT * FROM dot_member_subscriptions");
 assert.equal(s.paid_through_at,end/1000);
 assert.equal(s.credit_mode,"none");
});
test("Site B preserves usage on duplicate and renewed notifications; new purchase starts fresh cycle",t=>{
 const f=setup(t), b=sample("contractor","contractor-contractor1");
 f.attach(b);
 const id=crypto.randomUUID();
 f.events(b,{id});
 const entitlement=f.get("SELECT * FROM dot_contractor_entitlements");
 // Retained estimate belongs to the exact paid period, not a separate counter.
 f.db.exec("INSERT INTO spc2_jobs(id,industry,title,description,category,city,customer_private,customer_key_hash,bid_limit,status,created_at,updated_at) VALUES('fixture','construction','fixture','fixture','repair','Fontana','{}','placeholder',1,'open','2026','2026')");
 f.db.exec("INSERT INTO dot_contractor_board_jobs VALUES('fixture','contractor-contractor1','Fixture','Fontana','Scope','B',10000,1)");
 f.db.prepare("INSERT INTO dot_contractor_estimates (id,job_id,contractor_id,entitlement_id,total_cents,scope,materials,signed_by,line_items,business_name,created_at) VALUES('est','fixture',?,?,10000,'Scope','None','Synthetic','[]','Synthetic',?)").run(b.subjectId,entitlement.id,now/1000);
 f.events(b,{id,at:now+2000,eventAt:now+2000});
 f.events(b,{at:now+2000,eventAt:now+2000});
 assert.equal(f.get("SELECT COUNT(*) AS n FROM dot_member_site_b_cycles").n,1);
 assert.equal(f.get("SELECT COUNT(*) AS n FROM dot_contractor_estimates WHERE entitlement_id=?",entitlement.id).n,1);
 const newEnd=end+(end-start);
 f.events(b,{at:end+1000,eventAt:end+1000,paidThroughAt:newEnd,cycle:{periodStartMs:end,periodEndMs:newEnd}});
 const fresh=f.get("SELECT * FROM dot_contractor_entitlements WHERE period_start=?",end/1000);
 assert.equal(f.get("SELECT COUNT(*) AS n FROM dot_contractor_estimates WHERE entitlement_id=?",fresh.id).n,0);
 assert.equal(f.get("SELECT COUNT(*) AS n FROM dot_member_site_b_cycles").n,2);
 assert.equal(f.get("SELECT credit_mode FROM dot_member_subscriptions").credit_mode,"site_b");
});
test("Cancellation preserves paid access, refund revokes only this binding, late activation stays blocked",t=>{
 const f=setup(t), b=sample("customer","customer-membership");
 f.attach(b); f.events(b);
 f.db.prepare("INSERT INTO dot_customer_entitlements VALUES('manual',?,?,?,'active')").run(b.subjectId,end/1000,(end+10000)/1000);
 f.events(b,{status:"canceled",cycle:null,at:now+5000,eventAt:now+5000});
 assert.equal(f.get("SELECT status FROM dot_customer_entitlements WHERE id!='manual'").status,"active");
 f.events(b,{status:"suspended",cycle:null,paidThroughAt:null,reversal:true,at:now+7000,eventAt:now-500});
 f.events(b,{at:now+9000,eventAt:now+9000});
 assert.equal(f.get("SELECT status FROM dot_customer_entitlements WHERE id!='manual'").status,"revoked");
 assert.equal(f.get("SELECT status FROM dot_customer_entitlements WHERE id='manual'").status,"active");
});
test("A stale event cannot mutate projection; failure rolls back log, cursor and paid linkage",t=>{
 const f=setup(t), b=sample("customer","customer-membership");
 f.attach(b);f.events(b);
 f.events(b,{at:now+3000,eventAt:now-3000,status:"suspended",cycle:null,paidThroughAt:null});
 assert.equal(f.get("SELECT status FROM dot_member_subscriptions").status,"active");
 assert.throws(()=>f.events(b,{at:now+2000,eventAt:now+2000,cycle:{periodStartMs:start+1000,periodEndMs:end}}),/Overlapping active customer/);
 assert.equal(f.get("SELECT COUNT(*) AS n FROM spc2_membership_webhook_events").n,2);
 assert.equal(f.get("SELECT COUNT(*) AS n FROM dot_customer_entitlements").n,1);
 assert.equal(f.get("SELECT provider_event_at FROM spc2_billing_event_cursors").provider_event_at,now);
});
test("Wrong role or price, mis-matched paid end, missing cycle, and future start fail closed",t=>{
 const f=setup(t), b=sample("customer","customer-membership");
 f.attach(b);
 const verified={status:"active",monthlyCents:999,verifiedAt:now,paidThroughAt:end,nextBillingAt:end};
 for(const attempt of [
  {binding:{...b,subjectRole:"contractor"},verified,cycle:charge},
  {binding:b,verified:{...verified,monthlyCents:1},cycle:charge},
  {binding:b,verified,cycle:{...charge,periodEndMs:end-1}},
  {binding:b,verified,cycle:{...charge,periodStartMs:now+1000}},
 ]) assert.throws(()=>prepare(f.DB,attempt),/verified|Invalid/);
});

test("A provider update cannot invent a paid window; it can retain an existing exact window",t=>{
 const f=setup(t),b=sample("customer","customer-membership");
 f.attach(b);
 f.events(b,{cycle:null});
 assert.equal(f.get("SELECT COUNT(*) AS n FROM dot_member_subscriptions").n,0);
 f.events(b,{eventAt:now+2000,at:now+2000});
 f.events(b,{eventAt:now+3000,at:now+3000,cycle:null});
 assert.equal(f.get("SELECT COUNT(*) AS n FROM dot_customer_entitlements").n,1);
 assert.equal(f.get("SELECT paid_through_at FROM dot_member_subscriptions").paid_through_at,end/1000);
});

test("Exact-second provider sale wins the activation tie; stale activation cannot overwrite it",t=>{
 const f=setup(t),b=sample("customer","customer-membership");
 f.attach(b);
 f.events(b,{cycle:null,status:"pending",paidThroughAt:null,providerEventType:"BILLING.SUBSCRIPTION.ACTIVATED"});
 f.events(b,{providerEventType:"PAYMENT.SALE.COMPLETED"});
 f.events(b,{cycle:null,status:"pending",paidThroughAt:null,providerEventType:"BILLING.SUBSCRIPTION.UPDATED"});
 assert.equal(f.get("SELECT status FROM dot_member_subscriptions").status,"active");
 assert.equal(f.get("SELECT COUNT(*) AS n FROM dot_customer_entitlements").n,1);
 assert.equal(f.get("SELECT event_priority FROM spc2_billing_event_cursors").event_priority,2);
});

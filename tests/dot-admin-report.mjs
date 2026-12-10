import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { dotAdminReport } from '../cloudflare/dot-admin-report.mjs';

const now=new Date('2026-12-10T12:00:00Z');
const sec=Math.floor(now.getTime()/1000);
function makeDb(files=[]) {
  const local=new DatabaseSync(':memory:',{enableForeignKeyConstraints:true});
  for(const f of files) local.exec(readFileSync(new URL('../cloudflare/'+f,import.meta.url),'utf8'));
  const statements=[];
  const DB={prepare(sql){
    statements.push(sql);
    assert.match(sql.trim(),/^(SELECT|WITH)\b/i);
    const statement=local.prepare(sql);
    return {async all(){return {results:statement.all()};},bind(...p){return {async all(){return {results:statement.all(...p)};}};}};
  }};
  return {local,DB,statements};
}
const date=value=>Date.parse(value)/1000;
function member(local,id,key,options={}) {
  const {role='professional',account='owner-PII-not-in-report',status='active',credit='unknown',through=sec+6000}=options;
  local.prepare(`INSERT INTO dot_member_subscriptions
    (id,subject_role,subject_id,package_key,package_label,monthly_cents,status,paid_through_at,verified_at,credit_mode)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(id,role,account,key,'Customer-private label',999,status,through,sec,credit);
}
function event(local,id,membership,key,at,cents,currency,status) {
  local.prepare('INSERT INTO dot_member_billing_records VALUES(?,?,?,?,?,?,?,?)').run(id,membership,key,at,cents,currency,status,'Receipt PII');
}
test('no data and unavailable data are different, and no guessed key becomes a known package',async()=>{
  const {local,DB,statements}=makeDb(['dot-membership-center.sql']);
  const report=await dotAdminReport({DB},{now});
  assert.equal(report.packageCoverage.expectedSlots,14);
  assert.equal(report.packageCoverage.expectedDivisions,6);
  assert.equal(report.packageCoverage.identifiedSlots,9);
  assert.equal(report.packageCoverage.unverifiedSlots,5);
  assert.equal(report.packageCoverage.slots.find(x=>x.label==='Opportunity Monitor').key,null);
  assert.equal(report.packageCoverage.slots.find(x=>x.key==='construction-essential').activeCount,0);
  assert.equal(report.sources.members.available,true);
  assert.deepEqual(report.sources.jobScreening,{available:false,data:null});
  assert.deepEqual(report.revenue.byCurrencyDate,[]);
  assert.equal(report.revenue.available,true);
  assert.ok(statements.every(sql=>/^(SELECT|WITH)\b/i.test(sql.trim())));
  assert.equal((await dotAdminReport({}, {now})).revenue.available,false);
  local.close();
});
test('trusted billing projection counts each event once, never mixes currencies, and withholds ambiguous net',async()=>{
  const {local,DB}=makeDb(['dot-membership-center.sql']);
  member(local,'m1','construction-essential',{through:sec-5});
  member(local,'m2','secret-user@example.test',{through:null});
  event(local,'p1','m1','p1',date('2026-12-10T05:00:00Z'),10000,'USD','paid');
  event(local,'p2','m2','p2',date('2026-12-10T05:15:00Z'),6000,'CAD','paid');
  event(local,'r1','m1','r1',date('2026-12-10T08:00:00Z'),-2500,'USD','partially_refunded');
  event(local,'r2','m2','r2',date('2026-12-09T08:00:00Z'),1200,'USD','refunded');
  event(local,'du1','m1','du',date('2026-12-09T08:00:00Z'),1000,'USD','paid');
  event(local,'du2','m2','du',date('2026-11-01T08:00:00Z'),1000,'USD','paid');
  event(local,'pending','m2','pending',sec-100,1000,'USD','pending');
  event(local,'failed','m2','failed',sec-100,1500,'USD','failed');
  event(local,'bad-currency','m2','bad',sec-100,500,'eur','paid');
  event(local,'future','m1','future',sec+10,500,'USD','paid');
  const report=await dotAdminReport({DB},{now});
  assert.deepEqual(report.revenue.byCurrencyDate,[
    {date:'2026-12-10',currency:'CAD',verifiedGrossCents:6000,verifiedRefundCents:0,netCents:6000,excludedCount:0},
    {date:'2026-12-10',currency:'USD',verifiedGrossCents:10000,verifiedRefundCents:2500,netCents:7500,excludedCount:0},
    {date:'2026-12-09',currency:'USD',verifiedGrossCents:0,verifiedRefundCents:0,netCents:null,excludedCount:2}
  ]);
  assert.equal(report.revenue.unresolvedCount,3);
  assert.equal(report.sources.billing.data.pending,1);
  assert.ok(report.issues.some(r=>r.code==='billing-failed'&&r.count===1));
  assert.ok(report.issues.some(r=>r.code==='paid-through-passed'&&r.count===1));
  assert.ok(report.issues.some(r=>r.code==='paid-through-missing'&&r.count===1));
  const json=JSON.stringify(report);
  for(const secret of ['secret-user@example.test','owner-PII-not-in-report','Customer-private label','Receipt PII'])assert.ok(!json.includes(secret));
  local.close();
});
test('credit and operations exceptions surface in aggregate and never change business state',async()=>{
  const {local,DB}=makeDb(['schema.sql','dot-membership-center.sql','dot-contractor.sql',
    'dot-customer.sql','dot-per-project-schema.sql','dot-business-management-schema.sql','subscriber-payment-estimate-schema.sql']);
  local.exec('CREATE TABLE dot_job_screening (job_id TEXT, account_id TEXT, state TEXT, version INTEGER)');
  local.prepare('INSERT INTO dot_job_screening VALUES (?,?,?,?)').run('secret job','secret account','needs_info',2);
  local.prepare('INSERT INTO dot_job_screening VALUES (?,?,?,?)').run('secret job2','secret account','not-a-valid-state-PII',2);
  member(local,'m1','contractor-contractor1',{role:'contractor',credit:'site_b'});
  member(local,'m2','construction-essential',{credit:'ledger'});
  member(local,'m3','construction-professional',{credit:'ledger'});
  local.prepare('INSERT INTO dot_member_credit_periods VALUES (?,?,?,?,?,?,?)').run('period1','m2',sec-300,sec+300,null,1,0);
  local.prepare('INSERT INTO dot_member_credit_periods VALUES (?,?,?,?,?,?,?)').run('period2','m2',sec-200,sec+500,null,null,0);
  local.prepare('INSERT INTO dot_member_credit_usage VALUES (?,?,?,?,?,?,?)').run('use1','period1','included',sec-50,2,'Private job name','private link');
  local.prepare("INSERT INTO spc2_business_management_intake VALUES (?,?,?,'requested',?,?)")
    .run('uuid-1','Private Business','Private request',now.toISOString(),now.toISOString());
  const report=await dotAdminReport({DB},{now});
  assert.deepEqual(report.sources.credits.data,{activeLedgerMemberships:2,missingCycles:1,overlappingCycles:1,
    unknownBalances:1,overdrawnMemberships:1});
  assert.equal(report.sources.siteB.data.missingExactCycles,1);
  assert.equal(report.sources.businessManagement.data.requested,1);
  assert.deepEqual(report.sources.jobScreening.data,{needs_info:1,unknown:1});
  assert.ok(report.issues.some(r=>r.code==='job-screening-needs-info'));
  assert.ok(report.issues.some(r=>r.code==='management-requests'));
  assert.ok(!/secret account|Private Business|Private job name|not-a-valid-state-PII/.test(JSON.stringify(report)));
  assert.equal(local.prepare('SELECT COUNT(*) n FROM dot_member_credit_usage').get().n,1);
  local.close();
});

test('only the trusted release mapping completes the five remaining package slots without merging packages',async t=>{
 const {local,DB}=makeDb(['dot-membership-center.sql']);t.after(()=>local.close());
 const keys={customer:'verified-customer-fixture','bids-monitor':'verified-monitor-fixture','bids-managed':'verified-managed-fixture',
  'bids-executive':'verified-executive-fixture','business-management':'verified-management-fixture'};
 for(const [id,key] of Object.entries(keys))member(local,id,key);
 const report=await dotAdminReport({DB,DOT_ADMIN_PACKAGE_MAP_JSON:JSON.stringify(keys)},{now});
 assert.equal(report.packageCoverage.identifiedSlots,14);
 assert.equal(report.packageCoverage.unverifiedSlots,0);
 assert.strictEqual(report.packageCoverage.slots.find(slot=>slot.label==='Executive Bid Desk').activeCount,1);
 assert.deepEqual(report.packageCoverage.slots.find(slot=>slot.key==='contractor-contractor2').policy,
  {maxProjectCents:20000000,estimatesPerCycle:6,exclusiveBoard:true});
 keys['business-management']='contractor-contractor2';
 const bad=await dotAdminReport({DB,DOT_ADMIN_PACKAGE_MAP_JSON:JSON.stringify(keys)},{now});
 assert.equal(bad.packageCoverage.identifiedSlots,13);
});

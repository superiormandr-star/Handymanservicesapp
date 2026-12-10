import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

// Syntax, dependencies, repeatability and rollback against a disposable SQLite
// clone of the live D1 catalog only. Do not pass an export containing live rows.
const root=fileURLToPath(new URL('..',import.meta.url));
if(process.argv.length!==3)throw Error('Usage: node scripts/rehearse-cloudflare-migrations.mjs <read-only-schema-catalog.json>');
const catalog=JSON.parse(readFileSync(resolve(process.argv[2]),'utf8'));
const db=new DatabaseSync(':memory:');
const ordered=['dot-customer','dot-customer-entitlements','dot-contractor','dot-membership-center',
 'spc2-billing-bindings','spc2-subject-billing','spc2-subject-entitlements','spc2-subject-renewal','dot-job-screening',
 'dot-division-selection','dot-estimate-feedback','dot-division-estimate-feedback','dot-operational-policy',
 'dot-per-project-schema','dot-business-management-schema','dot-daily-operations-schema','dot-service-purchaser',
 'spc2-master-records','spc2-owner-notifications'];
const snapshot=()=>db.prepare("SELECT type,name,sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type,name").all();
const fixture=()=>JSON.stringify([
 db.prepare("SELECT * FROM spc2_jobs WHERE id='fixture-job'").get(),
 db.prepare("SELECT * FROM spc2_customer_accounts WHERE id='fixture-customer'").get(),
 db.prepare("SELECT * FROM spc2_applications WHERE id='fixture-professional'").get(),
 db.prepare("SELECT * FROM dot_daily_operations WHERE operational_date='2026-12-09'").get()
]);
try{
 db.exec('PRAGMA foreign_keys=ON');
 for(const x of catalog){
  if(!['table','index','trigger'].includes(x.type)||typeof x.sql!=='string'||!/^CREATE\s/i.test(x.sql))throw Error('Not a schema-only catalog');
  db.exec(x.sql);
 }
 db.exec(`
 INSERT INTO spc2_jobs(id,industry,title,description,city,customer_private,customer_key_hash,bid_limit,created_at,updated_at)
   VALUES('fixture-job','construction','Synthetic job','Example only','Fontana','{}','fixture',3,'2026-12-09','2026-12-09');
 INSERT INTO spc2_customer_accounts VALUES('fixture-customer','Synthetic','fixture','2026-12-09');
 INSERT INTO spc2_applications(id,business,email,city,industry,tier,services_json,coverage_mode,coverage_json)
   VALUES('fixture-professional','Synthetic','synthetic@example.invalid','Fontana','construction','essential','[]','cities','{}');
 INSERT INTO dot_daily_operations VALUES('2026-12-09','2026-12-10T07:15:07.000Z','[]','[]');
 `);
 const existing=fixture(),initial=snapshot();
 const apply=()=>{for(const f of ordered){try{db.exec(readFileSync(resolve(root,'cloudflare',f+'.sql'),'utf8'));}catch(e){throw Error(f+': '+e.message,{cause:e});}}};
 db.exec('BEGIN');
 apply();
 const staged=snapshot();
 assert.ok(staged.length>initial.length);
 assert.equal(fixture(),existing);
 for(const object of initial)assert.deepEqual(staged.find(a=>a.type===object.type&&a.name===object.name),object,'preserve '+object.name);
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
 db.exec('ROLLBACK');
 assert.deepEqual(snapshot(),initial);assert.equal(fixture(),existing);
 apply();apply();assert.deepEqual(snapshot(),staged);assert.equal(fixture(),existing);
 console.log(ordered.length+' additive D1 schema scripts: preview rollback, two idempotent runs, and existing catalog and synthetic records preserved.');
}finally{db.close();}

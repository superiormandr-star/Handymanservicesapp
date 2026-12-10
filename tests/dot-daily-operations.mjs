import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {recordDotDailyReport,readDotDailyReports} from '../cloudflare/dot-daily-operations.mjs';

const file=name=>readFileSync(new URL('../cloudflare/'+name,import.meta.url),'utf8');
const migration='dot-daily-operations-schema.sql';
const now=new Date('2026-12-10T07:59:59.999Z');
function fixture(files=[]){
  const local=new DatabaseSync(':memory:');
  for(const name of files)local.exec(file(name));
  const statements=[];
  const DB={prepare(sql){
    statements.push(sql);
    const statement=local.prepare(sql);
    const wrap=(params=[])=>({
      bind:(...p)=>wrap(p),
      all:async()=>({success:true,results:statement.all(...params)}),
      first:async()=>statement.get(...params)??null,
      run:async()=>({success:true,meta:{changes:statement.run(...params).changes}}),
    });
    return wrap();
  }};
  return {local,statements,env:{DB,DOT_DAILY_OPERATIONS_ENABLED:'1'}};
}

test('feature off performs no queries; missing schema fails without running the report',async()=>{
  const {env,statements}=fixture();
  const off={...env,DOT_DAILY_OPERATIONS_ENABLED:'yes'};
  assert.deepEqual(await recordDotDailyReport(off,{now}),{ok:false,reason:'disabled'});
  assert.deepEqual(await readDotDailyReports(off),{ok:false,reason:'disabled'});
  assert.equal(statements.length,0);
  assert.deepEqual(await recordDotDailyReport(env,{now}),{ok:false,reason:'unavailable'});
  assert.match(statements[0],/FROM dot_daily_operations/);
  assert.equal(statements.length,1);
  assert.deepEqual(await readDotDailyReports(env),{ok:false,reason:'unavailable'});
});

test('complete source outage allows retry rather than recording false zeroes',async()=>{
  const {env,local}=fixture([migration]);
  assert.deepEqual(await recordDotDailyReport(env,{now}),{ok:false,reason:'unavailable'});
  assert.deepEqual(await readDotDailyReports(env),{ok:true,reports:[]});
  local.exec('CREATE TABLE spc2_jobs(status TEXT)');
  assert.deepEqual(await recordDotDailyReport(env,{now}),{ok:true,created:true,date:'2026-12-09'});
  const {reports:[report]}=await readDotDailyReports(env);
  assert.ok(!report.unavailableSources.includes('jobs'));
  assert.ok(report.unavailableSources.includes('billing'));
  assert.ok(report.unavailableSources.includes('revenue'));
  assert.ok(report.alerts.some(alert=>alert.code==='source-unavailable'&&alert.count===report.unavailableSources.length));
});

test('concurrent retries are idempotent at the Pacific midnight cutoff; snapshots retain no customer details',async()=>{
  const {env,local,statements}=fixture([migration]);
  local.exec("CREATE TABLE dot_job_screening(state TEXT,assessment_json TEXT); INSERT INTO dot_job_screening VALUES('pending', '{\"customer\":\"private-label\"}')");
  const outcomes=await Promise.all([recordDotDailyReport(env,{now}),recordDotDailyReport(env,{now}),recordDotDailyReport(env,{now})]);
  assert.equal(outcomes.filter(o=>o.created).length,1);
  assert.ok(outcomes.every(o=>o.ok&&o.date==='2026-12-09'));
  assert.equal((await recordDotDailyReport(env,{now:new Date(now.getTime()+1)})).date,'2026-12-10');
  const before=statements.length;
  assert.equal((await recordDotDailyReport(env,{now})).created,false);
  assert.equal(statements.length,before+1);
  const read=await readDotDailyReports(env);
  assert.deepEqual(read.reports.map(r=>r.date),['2026-12-10','2026-12-09']);
  assert.ok(read.reports.every(r=>r.alerts.some(a=>a.code==='job-screening-pending'&&a.count===1)));
  assert.doesNotMatch(JSON.stringify(read),/private-label|assessment_json/);
  assert.ok(statements.filter(sql=>!/^(SELECT|WITH)\b/.test(sql.trim())).every(sql=>/INSERT INTO dot_daily_operations/.test(sql)));
});

test('report history is bounded and strips even unknown persisted codes and fields',async()=>{
  const {env,local}=fixture([migration]);
  const add=local.prepare('INSERT INTO dot_daily_operations VALUES(?,?,?,?)');
  for(let d=1;d<=20;d++){
    const date=`2026-12-${String(d).padStart(2,'0')}`;
    add.run(date,`${date}T18:00:00.000Z`,'[{"code":"billing-pending","count":2,"detail":"not-public"},{"code":"not-public","count":1}]','["members","not-public"]');
  }
  const {reports}=await readDotDailyReports(env);
  assert.equal(reports.length,14);
  assert.equal(reports[0].date,'2026-12-20');
  assert.deepEqual(reports[0].alerts,[{code:'billing-pending',count:2}]);
  assert.deepEqual(reports[0].unavailableSources,['members']);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { siteBStandaloneEstimate } from '../cloudflare/dot-site-b-standalone-estimate.mjs';

const terms = [
  ['contractor-contractor1', 7, 17500, 'AQCG2CYFQUMCS', 'standard'],
  ['contractor-contractor2', 6, 50000, '45C3PYML6MRXN', 'semi-complex'],
  ['contractor-contractor3', 12, 100000, '95NV387CYHTBS', 'detailed, itemized'],
];
for (const [tier, limit, cents, hostedId, kind] of terms) {
  test(tier + ' only offers the matching one-time service after exhaustion', () => {
    const context = { tier, limit, used: limit, accountEligible: true, activePeriods: 1 };
    assert.deepEqual(siteBStandaloneEstimate(context), { cents, hostedId, kind, currency: 'USD' });
    for (const patch of [
      { used: limit - 1 }, { activePeriods: 0 }, { activePeriods: 2 }, { accountEligible: false },
      { used: '7' }, { limit: 0 }, { tier: 'construction-professional' }, { tier: 'bids-managed' }
    ]) assert.equal(siteBStandaloneEstimate({ ...context, ...patch }), null);
  });
}

import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import worker from '../cloudflare/worker.mjs';

test('real Site B account endpoint returns only exhausted active tiers and never exposes an unauthorized offer', async t => {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  for (const file of ['schema','dot-customer','dot-contractor']) {
    sql.exec(readFileSync(new URL('../cloudflare/'+file+'.sql',import.meta.url),'utf8'));
  }
  const DB = { prepare(statement) { return { bind(...values) {
    const query = sql.prepare(statement);
    return { first: async()=>query.get(...values), all: async()=>({results:query.all(...values)}) };
  }}; }};
  const now = Math.floor(Date.now()/1000);
  const key = 'a'.repeat(64), expiredKey = 'b'.repeat(64);
  const create = (k) => {
    const id = randomUUID();
    sql.prepare('INSERT INTO dot_contractor_profiles(id,key_hash,business,email,license_no,created_at) VALUES(?,?,?,?,?,?)')
      .run(id,createHash('sha256').update(k).digest('hex'),'Fixture','test@example.invalid','no-license-collected',now);
    return id;
  };
  const current = create(key), expired = create(expiredKey);
  const env = { DB, DOT_CONTRACTOR_APPROVED_TERMS:'1', DOT_SITE_B_OPEN_ENROLLMENT:'1' };
  const call = (k) => worker.fetch(new Request('https://fixture.invalid/api/dot/contractor/account',{
    headers:k?{'x-contractor-key':k}:{}
  }),env);
  const get = async k => {
    const r = await call(k);
    assert.equal(r.status,200);
    assert.match(r.headers.get('cache-control'),/no-store/);
    return (await r.json()).allowances;
  };
  sql.prepare("INSERT INTO dot_contractor_entitlements VALUES(?,?,?,?,?,'active')")
    .run(randomUUID(),expired,terms[0][0],now-1800,now-5);
  assert.equal((await call()).status,401);
  assert.deepEqual(await get(expiredKey),[]);
  for (let i=0;i<terms.length;i++){
    const [tier,limit,cents,hostedId]=terms[i], entitlement=randomUUID();
    sql.prepare("INSERT INTO dot_contractor_entitlements VALUES(?,?,?,?,?,'active')")
      .run(entitlement,current,tier,now-120,now+3600);
    assert.equal((await get(key)).find(row=>row.tier===tier).standaloneEstimate,null);
    for(let n=0;n<limit;n++){
      const job=randomUUID();
      sql.prepare("INSERT INTO spc2_jobs(id,industry,title,description,city,customer_private,customer_key_hash,bid_limit,created_at,updated_at) VALUES(?,'construction','Private','Private','Fontana','{}','fixture',2,'fixture','fixture')").run(job);
      sql.prepare('INSERT INTO dot_contractor_board_jobs VALUES(?,?,?,?,?,?,?,?)').run(job,tier,'Anonymized fixture','Fontana','Work scope reviewed','B',50000,now);
      sql.prepare('INSERT INTO dot_contractor_estimates(id,job_id,contractor_id,entitlement_id,total_cents,scope,materials,signed_by,line_items,business_name,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
        .run(randomUUID(),job,current,entitlement,50000,'Private scope','Fixture material','Fixture signer','[]','Fixture',now);
    }
    const allowance=(await get(key)).find(row=>row.tier===tier);
    assert.equal(allowance.remaining,0);
    assert.equal(allowance.standaloneEstimate.hostedId,hostedId);
    assert.equal(allowance.standaloneEstimate.cents,cents);
  }
});

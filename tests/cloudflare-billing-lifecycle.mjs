import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import worker from '../cloudflare/worker.mjs';

test('Cloudflare D1 lifecycle dedupes provider races and preserves reversal holds and expiry',async(t)=>{
 const db=new DatabaseSync(':memory:'); t.after(()=>db.close());
 for(const name of ['membership-schema','dot-membership-center','spc2-billing-bindings'])
  db.exec(readFileSync(new URL('../cloudflare/'+name+'.sql',import.meta.url),'utf8'));
 const DB={
  prepare(sql){const statement=db.prepare(sql);const prep=(params=[])=>({
   first:async()=>statement.get(...params)??null,
   all:async()=>({results:statement.all(...params)}),run:async()=>({meta:{changes:Number(statement.run(...params).changes)}}),
   transaction:()=>({meta:{changes:Number(statement.run(...params).changes)}}),
   bind:(...p)=>prep(p)
  });return prep();},
  async batch(statements){db.exec('BEGIN');try{const result=statements.map(s=>s.transaction());db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}}
 };
 const stub=globalThis.fetch; t.after(()=>{globalThis.fetch=stub;});
 const origin='https://fixture.invalid';
 const plan='P-2K759018XE8664423NL5GR2I',sid='I-FIXTURE',now=Date.now();
 const paidThrough=new Date(now+8_640_000).toISOString();
 const sub={id:sid,plan_id:plan,status:'ACTIVE',billing_info:{last_payment:{time:new Date(now-10_000).toISOString(),amount:{value:'25.00',currency_code:'USD'}},next_billing_time:paidThrough}};
 let signed=false, delivered=0;
 globalThis.fetch=async(url)=>{
  const u=new URL(url); assert.equal(u.hostname,'api-m.paypal.com'); delivered++;
  if(u.pathname.endsWith('/token'))return Response.json({access_token:'fixture'});
  if(u.pathname.endsWith('/verify-webhook-signature'))return Response.json({verification_status:signed?'SUCCESS':'FAILURE'});
  if(u.pathname.endsWith('/plans/'+plan))return Response.json({id:plan,status:'ACTIVE',billing_cycles:[{tenure_type:'REGULAR',total_cycles:0,frequency:{interval_unit:'MONTH',interval_count:1},pricing_scheme:{fixed_price:{value:'25.00',currency_code:'USD'}}}]});
  if(u.pathname.endsWith('/subscriptions/'+sid))return Response.json(sub);
  throw Error('Unexpected fixture request: '+u.pathname);
 };
 const env={DB,SPC2_BILLING_LIFECYCLE:'1',PAYPAL_CLIENT_ID:'fixture',PAYPAL_CLIENT_SECRET:'fixture',PAYPAL_ENVIRONMENT:'live',PAYPAL_WEBHOOK_ID:'fixture'};
 const post=(path,body,headers={})=>worker.fetch(new Request(origin+path,{method:'POST',body:JSON.stringify(body),headers:{'content-type':'application/json',...headers}}),env);
 const joined=await post('/api/join',{business:'Synthetic Shop',city:'Fontana',email:'fake@example.invalid',industry:'automotive',membership:'essential',services:'Tires',coverageMode:'cities',coverageAreas:'Fontana'});
 assert.equal(joined.status,201);const {requestId,accessKey}=await joined.json();
 sub.custom_id=requestId;
 db.prepare('UPDATE spc2_applications SET paypal_subscription_id=? WHERE id=?').run(sid,requestId);
 const headers={'paypal-transmission-id':'fixture','paypal-transmission-time':'fixture','paypal-transmission-sig':'fixture','paypal-auth-algo':'fixture','paypal-cert-url':'https://api.paypal.com/fixture'};
 const notify=(id,event_type,offset)=>post('/api/paypal/webhook',{id,event_type,create_time:new Date(now+offset).toISOString(),resource:event_type==='PAYMENT.SALE.COMPLETED'?{id:'SALE-TEST-123',billing_agreement_id:sid,state:'completed',create_time:sub.billing_info.last_payment.time,amount:{total:'25.00',currency:'USD'}}:{id:sid,billing_agreement_id:sid}},headers);
 const status=async()=>(await worker.fetch(new Request(origin+'/api/membership/status?id='+requestId,{headers:{'x-membership-key':accessKey}}),env)).json();
 assert.equal((await notify('invalid-signature','PAYMENT.SALE.COMPLETED',-7000)).status,403);
 assert.equal((await status()).active,false);signed=true;
 const race=await Promise.all([notify('same-event','PAYMENT.SALE.COMPLETED',-7000),notify('same-event','PAYMENT.SALE.COMPLETED',-7000)]);
 assert.ok((await Promise.all(race.map(r=>r.json()))).some(v=>v.duplicate));
 assert.equal(db.prepare('SELECT count(*) AS n FROM spc2_membership_webhook_events').get().n,1);
 assert.equal((await status()).active,true);
 assert.equal((await status()).paidThroughAt,Math.floor(Date.parse(paidThrough)/1000));
 assert.equal(db.prepare('SELECT count(*) AS n FROM dot_member_billing_records').get().n,1);
 let inactive=(await notify('old-sensitive','BILLING.SUBSCRIPTION.PAYMENT.FAILED',-8000));assert.equal((await inactive.json()).activation,'unchanged');
 assert.equal((await status()).active,true);
 db.prepare('UPDATE dot_member_subscriptions SET paid_through_at=?').run(Math.floor(now/1000)-1);
 assert.equal((await status()).active,false);
 await notify('renew','PAYMENT.SALE.COMPLETED',-6000);assert.equal((await status()).active,true);
 await Promise.all([notify('old-refund','PAYMENT.SALE.REFUNDED',-9000),notify('overlap','PAYMENT.SALE.COMPLETED',-5000)]);
 assert.equal((await status()).active,false);
 assert.equal((await status()).status,'suspended');
 assert.equal((await (await notify('later','PAYMENT.SALE.COMPLETED',-4000)).json()).activation,'unchanged');
 assert.equal((await status()).active,false);
 assert.equal(db.prepare('SELECT count(*) AS n FROM dot_member_billing_records').get().n,1,'provider sale references deduplicate billing');
 assert.equal(db.prepare('SELECT reversal_hold FROM spc2_billing_event_cursors').get().reversal_hold,1);
 assert.ok(delivered>0,'only the synthetic fetch received requests');
});

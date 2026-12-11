import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
test('Construction offers both plan tracks in its opening panel and uses existing routes and prices',()=>{
 const app=read('public/app.js'), home=read('public/index.html'), worker=read('cloudflare/worker.mjs');
 const [chooser]=app.match(/<section class="construction-chooser"[\s\S]*?<\/section>/)||[];
 assert.ok(chooser);
 assert.ok(app.indexOf(chooser)<app.indexOf('Explore construction services'));
 const [siteA,siteB]=chooser.match(/<article class="construction-choice">[\s\S]*?<\/article>/g);
 assert.match(siteA,/href="#construction-memberships"/);
 assert.match(siteB,/href="\/contractor-workspace"/);
 assert.match(home,/<a class="network-division" href="#construction">\s*<img[^>]+Superior_Construction_Network/);
 const entry=(key,region)=>{
  const amount=worker.match(new RegExp("'"+key+"':[^\\n]*amount:'(\\d+)\\.00'"))?.[1];
  assert.ok(amount,key);assert.ok(region.includes('$'+Number(amount).toLocaleString('en-US')),key);
 };
 for(const tier of ['essential','professional','elite'])entry('construction-'+tier,siteA);
 for(const tier of ['contractor1','contractor2','contractor3'])entry('contractor-'+tier,siteB);
 assert.doesNotMatch(chooser,/paypal\.com|bid-intelligence/);
 assert.match(app,/href="#customers">Post a Construction Job/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {extractOpenConstructionBids,publicBids} from '../cloudflare/manager-public-bids.mjs';
import {matchesPublicBidSearch} from '../public/manager-bid-intent.js';
const row=(id,name,date,status='Sent')=>'<tr data-ri="0"><td><a href="/bso/external/bidDetail.sda?docId='+id+'&amp;external=true">'+id+'</a></td>'+['','Public Works','','','Buyer',name,date,'',status].map(x=>'<td>'+x+'</td>').join('')+'</tr>';
const now=new Date('2026-12-07T18:00:00Z');
const active=row('OPEN-123','Del Rosa Drive Sidewalk','12/10/2026 10:00 AM');
test('intent excludes saved bid work and matches open construction bid queries',()=>{
  assert.equal(matchesPublicBidSearch('Find open public works bids'),true);
  assert.equal(matchesPublicBidSearch('Find open public works boots'),true);
  assert.equal(matchesPublicBidSearch('Open public works bits'),true);
  assert.equal(matchesPublicBidSearch('Find work boots for public works'),false);
  assert.equal(matchesPublicBidSearch('Show my saved construction bids'),false);
  assert.equal(matchesPublicBidSearch('Estimate my asphalt job'),false);
});
test('construction type, future Pacific deadlines, status and duplicate IDs are checked',()=>{
  const bids=extractOpenConstructionBids(active+active+
    row('OLD-123','Street paving','12/07/2026 09:00 AM')+
    row('OTHER-123','Accounting services','12/10/2026 10:00 AM')+
    row('CLOSED-123','Roof replacement','12/10/2026 10:00 AM','Canceled'),now);
  assert.deepEqual(bids,[{title:'Del Rosa Drive Sidewalk',description:'12/10/2026 10:00 AM Pacific · OPEN-123',url:'https://epro.sbcounty.gov/bso/external/bidDetail.sda?docId=OPEN-123&external=true&parentUrl=close'}]);
  assert.equal(extractOpenConstructionBids(active,now,'Find asphalt bids').length,0);
});
test('source fetch never follows redirects or sends the customer prompt',async()=>{
  const r=await publicBids('Find open bids',{now,transport:async(url,options)=>{
    assert.equal(new URL(url).hostname,'epro.sbcounty.gov');assert.equal(options.redirect,'error');
    assert.equal(new URL(url).search,'?openBids=true');
    return new Response('Bid Opening Date bidSearchResultsForm'+active,{headers:{'Content-Type':'text/html'}});
  }});
  assert.match(r.reply,/1 open construction bid /);
  assert.match((await publicBids('',{transport:async()=>new Response('bad',{status:403})})).reply,/couldn’t read/);
});

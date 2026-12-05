import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
const opening=html.match(/<section class="hero" id="home"[^>]*>[\s\S]*?<\/section>/)[0];
test('company identity is a non-navigation masthead separate from all three division links',()=>{
 const masthead=opening.match(/<div class="network-identity">[\s\S]*?<div class="network-welcome">/)[0];
 assert.match(masthead,/Superior_ProConnect_Master\.jpg/);
 assert.match(masthead,/Superior ProConnect <em>Network<\/em>/);
 assert.doesNotMatch(masthead,/<a\s/);
 const links=[...opening.matchAll(/<a class="network-division[^"]*" href="([^"]+)"/g)].map(m=>m[1]);
 assert.deepEqual(links,['/bid-intelligence.html','#construction','#automotive']);
 for(const logo of ['Superior_Contractor_Bids','Superior_Construction_Network','Superior_Automotive_Network'])assert.match(opening,new RegExp(logo+'\\.jpg'));
});
test('opening page explains contractor bids, both customer divisions and private customer contact details',()=>{
 assert.match(opening,/Discover private, commercial, industrial, residential development, subcontracting and public-sector bid opportunities/);
 assert.match(opening,/Post a project, compare estimates/);
 assert.match(opening,/mechanics, detailers, towing/);
 assert.match(opening,/Only the selected professional receives it/);
});

test('bid service explicitly covers private and public-sector projects',()=>{const bids=readFileSync(new URL('../public/bid-intelligence.html',import.meta.url),'utf8');for(const category of ['Commercial &amp; private development','Industrial &amp; infrastructure','Residential &amp; multifamily','Public works &amp; subcontracting'])assert.ok(bids.includes(category));});

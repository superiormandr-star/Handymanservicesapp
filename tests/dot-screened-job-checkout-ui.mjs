import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';

function setup() {
  const elements = new Map();
  class El {
    children = [];
    handlers = {};
    value = '';
    textContent = '';
    constructor(tagName) { this.tagName = tagName; }
    append(...nodes) { this.children.push(...nodes); }
    before(node) { this.previous = node; }
    after(node) { this.next = node; }
    addEventListener(name, fn) { this.handlers[name] = fn; }
    setAttribute() {}
    querySelector(selector) { return get(selector); }
    replaceChildren(...nodes) { this.children = nodes; }
    get childElementCount() { return this.children.length; }
    requestSubmit() { this.submission = this.handlers.submit({preventDefault(){}}); }
  }
  function get(id) {
    if (!elements.has(id)) elements.set(id, new El(id));
    return elements.get(id);
  }
  const document = {getElementById:get,querySelector:get,createElement:tag=>new El(tag)};
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const launch = (file, ctx) => runInNewContext(readFileSync(new URL('../public/'+file,import.meta.url),'utf8'), {document,URLSearchParams,window:{addEventListener(){}},...ctx});
  return {get,flush,launch};
}

test('only membership-required screening offers same-tab checkout, with no job key in the URL',async()=>{
  for(const state of ['reviewed','published','membership_required']){
    const {get,flush,launch}=setup();
    const h='#my-job/12345678-1234-1234-1234-123456789abc/'+ 'a'.repeat(64);
    launch('dot-job-screening-customer.js',{
      location:{hash:h},sessionStorage:{getItem:()=> 'customer-only-key'},
      fetch:async(path,opts)=>{
        assert.equal(path,'/api/job-screening/12345678-1234-1234-1234-123456789abc');
        assert.equal(opts.headers['x-customer-account'],'customer-only-key');
        return {ok:true,json:async()=>({job:{state}})};
      }
    });
    await flush();
    const panel=get('#customer-job-summary').next;
    const links=panel.children.filter(node=>node.tagName==='a');
    assert.equal(links.length,state==='membership_required'?1:0);
    if(links.length){
      assert.equal(links[0].href,'/membership-credits?role=customer#available-memberships');
      assert.equal(links[0].target,undefined);
      assert.match(panel.children[1].textContent,/saved and stays private/);
    }
  }
});

test('same-tab customer link loads available offers without starting checkout',async()=>{
  for(const [role,hash,key,expectReads] of [
    ['customer','#available-memberships','customer-fixture',1],
    ['customer','#available-memberships','',0],
    ['customer','','customer-fixture',0],
    ['contractor','#available-memberships','customer-fixture',0],
  ]){
    const {launch,get,flush}=setup(), reads=[];
    launch('dot-member-center.js',{
      location:{search:'?role='+role,hash},sessionStorage:{getItem:()=>key},
      fetch:async(path,opts)=>{
        reads.push(path);
        assert.equal(opts.headers['x-membership-key'],key);
        assert.equal(opts.headers['x-membership-role'],'customer');
        return {ok:true,json:async()=>({memberships:[],checkoutOptions:[{packageKey:'customer-standard',label:'Customer Membership',monthlyCents:999}]})};
      }
    });
    await flush();
    assert.deepEqual(reads,expectReads?['/api/membership-center']:[]);
    if(expectReads){
      assert.equal(get('member-access').previous.href,'/#customers');
      assert.equal(get('memberships').children[0].children[1].children[1].textContent,'Review recurring checkout');
    }
  }
});

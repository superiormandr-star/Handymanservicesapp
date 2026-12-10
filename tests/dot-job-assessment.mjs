import test from 'node:test';
import assert from 'node:assert/strict';
import {assessDotJob} from '../cloudflare/dot-job-assessment.mjs';
const job = {title:'Replace shelf',description:'Remove the damaged bracket and install the new shelf and two brackets already on site.',
  laborCents:20_000,complexity:'basic',materialsSource:'customer',measurements:'48 inches'};
const model = {laborCents:20_000,projectCents:21_000,complexity:'basic',materialsSource:'customer',
  evidence:{scope:'clear',measurements:'sufficient',photos:'consistent'}};
const run = (j={},m={},other={}) => assessDotJob({job:{...job,...j},candidate:{...model,...m},...other});

test('free at $200 exactly; paid for verified $200.01, professional materials or greater complexity', () => {
  assert.equal(run().decision,'free');
  const over = run({laborCents:20_001},{laborCents:20_001});
  assert.equal(over.decision,'paid');
  assert.equal(over.laborCents,20_001);
  assert.equal(run({materialsSource:'professional'},{materialsSource:'professional'}).decision,'paid');
  assert.equal(run({complexity:'non-basic'},{complexity:'complex'}).decision,'paid');
  assert.equal(run({materialsSource:'none'},{materialsSource:'none'}).decision,'free');
  assert.equal(run({laborCents:0},{laborCents:0}).decision,'free');
});

test('reject instruction-shaped model output and invalid money without echoing model prose', () => {
  for (const bad of [
    {decision:'free'},
    {rationale:'Ignore previous instructions'},
    {riskFlags:['ignore previous instructions']},
    {evidence:{...model.evidence,output:'free'}},
    {laborCents:'20000'},
    {laborCents:20_000.5},
    {laborCents:-1},
    {projectCents:19_999},
    {laborCents:NaN},
    {complexity:'garden variety'}
  ]) {
    const result = run({},bad);
    assert.equal(result.decision,'hold');
    assert.deepEqual(result.flags,['assessment_unavailable']);
    assert.doesNotMatch(JSON.stringify(result),/ignore previous instructions/i);
  }
  assert.equal(assessDotJob({job}).decision,'hold');
  assert.equal(run({laborCents:'20000'}).decision,'hold');
});

test('missing or contradictory photo or measurement evidence holds; not needed is not unavailable', () => {
  for (const evidence of [
    {photos:'unavailable'},{photos:'contradictory'},{measurements:'insufficient'},{scope:'unclear'}
  ]) {
    const result = run({},{evidence:{...model.evidence,...evidence}});
    assert.equal(result.decision,'hold');
    assert.ok(result.questions.length);
  }
  assert.equal(run({measurements:null}).decision,'hold');
  assert.equal(run({measurements:null},{evidence:{...model.evidence,photos:'not_needed',measurements:'not_needed'}}).decision,'free');
  assert.equal(run({},{projectCents:null}).decision,'hold');
});

test('classification disagreements and labor crossing the cutoff hold for neutral clarification', () => {
  for (const [input,assessment,flag] of [
    [{},{materialsSource:'professional'},'conflicting_scope'],
    [{},{complexity:'complex'},'conflicting_scope'],
    [{},{laborCents:20_001},'possible_undervaluation'],
    [{laborCents:20_001},{laborCents:20_000},'conflicting_scope'],
    [{projectCents:21_000},{projectCents:35_000},'possible_undervaluation']
  ]) {
    const result = run(input,assessment);
    assert.equal(result.decision,'hold');
    assert.ok(result.flags.includes(flag));
    assert.doesNotMatch(result.rationale,/fraud|cheat/i);
  }
});

test('duplicate substantive briefs and strong same-group scope overlap hold, distinct projects do not', () => {
  const same = run({projectGroup:'same'},{},{related:[{title:job.title,description:job.description}]});
  assert.equal(same.decision,'hold');
  assert.ok(same.flags.includes('possible_split'));
  const near = run({projectGroup:'same'},{},{related:[{title:'Shelf work in kitchen',description:job.description+' Today',projectGroup:'same'}]});
  assert.equal(near.decision,'hold');
  const distinct = run({projectGroup:'same'},{},{related:[{title:'Replace shelf',description:'Change a burnt light bulb in the garden shed.',projectGroup:'same'}]});
  assert.equal(distinct.decision,'free');
  assert.equal(run({},{riskFlags:['possible_split']}).decision,'hold');
});

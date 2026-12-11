import test from 'node:test';
import assert from 'node:assert/strict';
import { readySiteBExtraEstimate } from '../public/dot-site-b-extra-estimate.mjs';

const packages = [
  ['contractor-contractor1', 7, 17500, 'AQCG2CYFQUMCS'],
  ['contractor-contractor2', 6, 50000, '45C3PYML6MRXN'],
  ['contractor-contractor3', 12, 100000, '95NV387CYHTBS'],
];
for (const [tier, limit, cents, hostedId] of packages) {
  test(tier + ' requires authenticated active plan, exhaustion and confirmed matching checkout', () => {
    const account = { accountEligible: true, tiers: [tier] };
    const extraEstimateCheckout = { enabled: true, cents, hostedId, currency: 'USD' };
    const allowance = { tier, used: limit, limit, remaining: 0, extraEstimateCheckout };
    const f = (a = account, l = allowance, t = tier) => readySiteBExtraEstimate(t, a, l);
    assert.equal(f().action, 'https://www.paypal.com/ncp/payment/' + hostedId);
    assert.equal(f().cents, cents);
    assert.equal(f(null), null);
    assert.equal(f({ ...account, accountEligible: false }), null);
    assert.equal(f({ ...account, tiers: [] }), null);
    assert.equal(f(account, { ...allowance, used: limit - 1, remaining: 1 }), null);
    assert.equal(f(account, { ...allowance, extraEstimateCheckout: null }), null);
    assert.equal(f(account, { ...allowance, extraEstimateCheckout: { ...extraEstimateCheckout, cents: cents - 1 } }), null);
    assert.equal(f(account, { ...allowance, extraEstimateCheckout: { ...extraEstimateCheckout, hostedId: 'wrong' } }), null);
    assert.equal(f(account, allowance, 'construction-professional'), null);
    assert.equal(f(account, allowance, 'bids-managed'), null);
  });
}

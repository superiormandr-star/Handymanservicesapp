// Owner-supplied one-time checkout buttons. No subscription or credit grant.
const BUTTONS = Object.freeze({
  'contractor-contractor1': Object.freeze({ cents: 17500, hostedId: 'AQCG2CYFQUMCS', kind: 'standard' }),
  'contractor-contractor2': Object.freeze({ cents: 50000, hostedId: '45C3PYML6MRXN', kind: 'semi-complex' }),
  'contractor-contractor3': Object.freeze({ cents: 100000, hostedId: '95NV387CYHTBS', kind: 'detailed, itemized' }),
});

export function siteBStandaloneEstimate({ tier, accountEligible, used, limit, activePeriods }) {
  if (accountEligible !== true || activePeriods !== 1 || !Object.hasOwn(BUTTONS, tier) ||
      !Number.isSafeInteger(used) || !Number.isSafeInteger(limit) || limit < 1 || used < limit) return null;
  return { ...BUTTONS[tier], currency: 'USD' };
}

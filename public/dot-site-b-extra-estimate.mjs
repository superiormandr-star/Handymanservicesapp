// The workspace will receive a checkout offer only once verified one-time
// checkout and same-account fulfillment are wired into its authenticated API.
const offers = Object.freeze({
  'contractor-contractor1': Object.freeze({ cents: 17500, included: 7, hostedId: 'AQCG2CYFQUMCS', label: 'standard' }),
  'contractor-contractor2': Object.freeze({ cents: 50000, included: 6, hostedId: '45C3PYML6MRXN', label: 'semi-complex' }),
  'contractor-contractor3': Object.freeze({ cents: 100000, included: 12, hostedId: '95NV387CYHTBS', label: 'detailed, itemized' }),
});

export function readySiteBExtraEstimate(tier, account, allowance) {
  const offer = Object.hasOwn(offers, tier) ? offers[tier] : null;
  if (!offer || account?.accountEligible !== true ||
      !Array.isArray(account.tiers) || !account.tiers.includes(tier) ||
      allowance?.tier !== tier || allowance.remaining !== 0 ||
      allowance.limit !== offer.included || !Number.isSafeInteger(allowance.used) ||
      allowance.used < offer.included) return null;
  const checkout = allowance.extraEstimateCheckout;
  if (checkout?.enabled !== true || checkout.cents !== offer.cents ||
      checkout.currency !== 'USD' || checkout.hostedId !== offer.hostedId) return null;
  return { ...offer, action: 'https://www.paypal.com/ncp/payment/' + offer.hostedId };
}

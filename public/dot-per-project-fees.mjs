// USD integer cents. Each 1% fee rounds to the nearest cent, half up.
export function perProjectFees(projectValueCents) {
  if(!Number.isSafeInteger(projectValueCents) || projectValueCents<1 || projectValueCents>99_999_999_999) {
    throw new RangeError('Enter an amount above zero and below one billion dollars.');
  }
  const onePercent = Math.floor((projectValueCents+50)/100);
  return {currency:'USD',projectValueCents,upfrontCents:onePercent,contingentFeeEstimateCents:onePercent};
}

// Parse user-entered dollars without floating-point multiplication of decimal values.
export function perProjectFeesFromDollars(raw) {
  const match=String(raw).trim().match(/^((?:\d{1,9})|(?:\d{1,3}(?:,\d{3}){1,2}))(?:\.(\d{1,2}))?$/);
  if(!match) throw new Error('Enter a dollar amount, such as 200000.00.');
  const cents=Number(match[1].replaceAll(',',''))*100+Number((match[2]||'').padEnd(2,'0'));
  return perProjectFees(cents);
}

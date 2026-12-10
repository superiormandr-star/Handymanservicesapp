// Pure reducer. Existing paid-through must originate from verified payment records.
export function membershipLifecycle({providerStatus,eventType,paid,priorPaidThrough,nextBillingAt,now}) {
 const valid = v => Number.isSafeInteger(v) && v > now;
 const prior = valid(priorPaidThrough) ? priorPaidThrough : null;
 if (/SALE\.(REFUNDED|REVERSED)$/.test(eventType)) return {status:"suspended",paidThroughAt:null,active:false,review:true};
 if (providerStatus==="CANCELLED") return {status:"canceled",paidThroughAt:prior,active:!!prior,review:false};
 if (providerStatus==="EXPIRED") return {status:"expired",paidThroughAt:null,active:false,review:false};
 if (providerStatus==="SUSPENDED") return {status:"suspended",paidThroughAt:prior,active:false,review:false};
 if (/PAYMENT\.FAILED$/.test(eventType)) return {status:"past_due",paidThroughAt:prior,active:!!prior,review:false};
 if (providerStatus==="ACTIVE" && paid===true && valid(nextBillingAt)) return {status:"active",paidThroughAt:nextBillingAt,active:true,review:false};
 return {status:"pending",paidThroughAt:prior,active:false,review:true};
}

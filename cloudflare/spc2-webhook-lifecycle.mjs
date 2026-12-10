// Pure reducer. Existing paid-through must originate from verified payment records.
export function membershipLifecycle({providerStatus,eventType,paid,priorPaidThrough,nextBillingAt,now}) {
 const valid = v => Number.isSafeInteger(v) && v > now;
 const prior = valid(priorPaidThrough) ? priorPaidThrough : null;
 if (/SALE\.(REFUNDED|REVERSED)$/.test(eventType)) return {status:"suspended",paidThroughAt:null,active:false,review:true};
 if (providerStatus==="CANCELLED") return {status:"canceled",paidThroughAt:prior,active:!!prior,review:false};
 if (providerStatus==="EXPIRED") return {status:"expired",paidThroughAt:null,active:false,review:false};
 if (providerStatus==="SUSPENDED") return {status:"suspended",paidThroughAt:prior,active:false,review:false};
 if (/PAYMENT\.FAILED$/.test(eventType)) return {status:"past_due",paidThroughAt:prior,active:!!prior,review:false};
 if (providerStatus==="ACTIVE" && paid===true && valid(nextBillingAt)) return {status:"active",paidThroughAt:Math.max(prior||0,nextBillingAt),active:true,review:false};
 if (providerStatus==="ACTIVE" && prior) return {status:"active",paidThroughAt:prior,active:true,review:false};
 return {status:"pending",paidThroughAt:prior,active:false,review:true};
}

// A subscription being ACTIVE (or last_payment merely existing) is not proof
// that the signed notification paid this particular cycle.
const cents=value=>typeof value==='string'&&/^\d{1,8}(?:\.\d{1,2})?$/.test(value)?Math.round(Number(value)*100):null;
const day=86_400_000;
const saleId=id=>typeof id==='string'&&/^[A-Z0-9-]{6,80}$/.test(id);
export function verifiedProviderCycle({event,subscription,plan,now}){
 if(event?.event_type!=='PAYMENT.SALE.COMPLETED')return null;
 const r=event.resource,payment=subscription?.billing_info?.last_payment;
 const saleAt=Date.parse(r?.create_time||'');
 const paidAt=Date.parse(payment?.time||'');
 const eventAt=Date.parse(event.create_time||'');
 const next=Date.parse(subscription?.billing_info?.next_billing_time||'');
 const monthly=cents(plan?.amount);
 if(!saleId(r?.id)||r.state!=='completed'||r.billing_agreement_id!==subscription?.id
    ||r.amount?.currency!=='USD'||cents(r.amount?.total)!==monthly||monthly===null||monthly<=0
    ||payment?.amount?.currency_code!=='USD'||cents(payment.amount.value)!==monthly
    ||![saleAt,paidAt,eventAt,next].every(Number.isSafeInteger)||saleAt<=0
    ||Math.abs(saleAt-paidAt)>60_000||saleAt>eventAt+300_000||eventAt>now+300_000
    ||next<=now||next<=paidAt||next-paidAt>33*day)return null;
 return {periodStartMs:paidAt,periodEndMs:next,receipt:{transactionId:r.id,amountCents:monthly,atMs:saleAt}};
}

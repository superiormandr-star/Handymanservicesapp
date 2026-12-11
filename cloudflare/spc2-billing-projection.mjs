// Membership read models use epoch seconds. Provider input and event ordering use milliseconds.
const seconds=value=>Number.isSafeInteger(value)&&value>0?Math.floor(value/1000):null;
// Trusted server adapter; call only after provider verification.
export async function prepareBillingProjection(db, applicationId, verified) {
 const binding = await db.prepare("SELECT * FROM spc2_billing_bindings WHERE application_id=?").bind(applicationId).first();
 if (!binding) return [];
 if (binding.package_key !== verified.packageKey) throw new Error("Package mismatch");
 if (!Number.isSafeInteger(verified.monthlyCents) || verified.monthlyCents < 0 ||
 !Number.isSafeInteger(verified.verifiedAt) ||
 !["active","pending","past_due","suspended","canceled","expired"].includes(verified.status)) throw new Error("Invalid verified billing state");
 return [db.prepare(`INSERT INTO dot_member_subscriptions
 (id,subject_role,subject_id,package_key,package_label,monthly_cents,status,next_billing_at,paid_through_at,verified_at,credit_mode)
 SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE changes()=1
 ON CONFLICT(id) DO UPDATE SET status=excluded.status, monthly_cents=excluded.monthly_cents,
 next_billing_at=excluded.next_billing_at, paid_through_at=excluded.paid_through_at, verified_at=excluded.verified_at,
 credit_mode=CASE WHEN excluded.credit_mode='ledger' THEN 'ledger' ELSE dot_member_subscriptions.credit_mode END
 WHERE dot_member_subscriptions.subject_role=excluded.subject_role
 AND dot_member_subscriptions.subject_id=excluded.subject_id
 AND dot_member_subscriptions.package_key=excluded.package_key
 AND excluded.verified_at>=dot_member_subscriptions.verified_at`).bind(
 binding.membership_id,binding.subject_role,binding.subject_id,binding.package_key,
 verified.packageLabel,verified.monthlyCents,verified.status,seconds(verified.nextBillingAt),
 seconds(verified.paidThroughAt),seconds(verified.verifiedAt),verified.siteACreditMode===true?'ledger':'unknown')];
}

// Executed after event insertion in the same D1 transaction. changes() admits
// only the newly inserted notification, so retries cannot advance this cursor.
export function prepareBillingEventCursor(db,{subscriptionId,eventId,eventAt,isReversal,eventType}){
 // Provider timestamps can have one-second precision. A definitive verified
 // sale outranks a generic activation, and a terminal notice wins a tie.
 const priority=/CANCELLED|SUSPENDED|EXPIRED|PAYMENT\.FAILED/.test(eventType||'')?3:eventType==='PAYMENT.SALE.COMPLETED'?2:1;
 return db.prepare(`INSERT INTO spc2_billing_event_cursors
  (subscription_id,event_id,provider_event_at,event_priority,reversal_hold)
  SELECT ?,?,?,?,? WHERE changes()=1
  ON CONFLICT(subscription_id) DO UPDATE SET event_id=excluded.event_id,
  provider_event_at=MAX(excluded.provider_event_at,spc2_billing_event_cursors.provider_event_at),
  event_priority=excluded.event_priority, reversal_hold=excluded.reversal_hold
  WHERE spc2_billing_event_cursors.reversal_hold=0
  AND (excluded.reversal_hold=1 OR excluded.provider_event_at>spc2_billing_event_cursors.provider_event_at
   OR (excluded.provider_event_at=spc2_billing_event_cursors.provider_event_at AND excluded.event_priority>spc2_billing_event_cursors.event_priority))`)
  .bind(subscriptionId,eventId,eventAt,priority,isReversal?1:0);
}

export function prepareVerifiedSaleRecord(db,{subscriptionId,eventId,membershipId,receipt}){
 // The cursor must identify this accepted sale. The provider transaction ID, not
 // a delivery ID, deduplicates the payment. No provider document is inferred.
 return db.prepare(`INSERT INTO dot_member_billing_records
  (id,membership_id,event_key,posted_at,amount_cents,currency,status,receipt_ref)
  SELECT ?,?,?,?,?, 'USD','paid',NULL
  WHERE EXISTS(SELECT 1 FROM spc2_billing_event_cursors
   WHERE subscription_id=? AND event_id=? AND reversal_hold=0)
  AND EXISTS(SELECT 1 FROM dot_member_subscriptions WHERE id=?)
  ON CONFLICT(membership_id,event_key) DO NOTHING`).bind(crypto.randomUUID(),membershipId,'paypal-sale:'+receipt.transactionId,
   seconds(receipt.atMs),receipt.amountCents,subscriptionId,eventId,membershipId);
}

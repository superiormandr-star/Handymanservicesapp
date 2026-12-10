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
 VALUES (?,?,?,?,?,?,?,?,?,?,'unknown')
 ON CONFLICT(id) DO UPDATE SET status=excluded.status, monthly_cents=excluded.monthly_cents,
 next_billing_at=excluded.next_billing_at, paid_through_at=excluded.paid_through_at, verified_at=excluded.verified_at
 WHERE dot_member_subscriptions.subject_role=excluded.subject_role
 AND dot_member_subscriptions.subject_id=excluded.subject_id
 AND dot_member_subscriptions.package_key=excluded.package_key
 AND excluded.verified_at>dot_member_subscriptions.verified_at`).bind(
 binding.membership_id,binding.subject_role,binding.subject_id,binding.package_key,
 verified.packageLabel,verified.monthlyCents,verified.status,verified.nextBillingAt??null,
 verified.paidThroughAt??null,verified.verifiedAt)];
}

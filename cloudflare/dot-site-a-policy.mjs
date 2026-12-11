export const SITE_A_TERMS=Object.freeze({
 'construction-professional':Object.freeze({label:'Professional',maxCents:500_000,included:7}),
 'construction-elite':Object.freeze({label:'Elite',maxCents:1_500_000,included:7})
});
export const siteAPlanFor=cents=>Number.isSafeInteger(cents)&&cents>0?
 Object.keys(SITE_A_TERMS).find(k=>cents<=SITE_A_TERMS[k].maxCents)||null:null;

export function prepareVerifiedSiteACredits(db,{membershipId,subscriptionId,eventId,packageKey,cycle}){
 const terms=SITE_A_TERMS[packageKey];if(!terms||!cycle) return null;
 const start=Math.floor(cycle.periodStartMs/1000),end=Math.floor(cycle.periodEndMs/1000);
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<1_000_000_000||end<=start)return null;
 return db.prepare(`INSERT INTO dot_member_credit_periods(id,membership_id,period_start,period_end,renews_at,included_units,purchased_units)
 SELECT ?,m.id,?,?,?,?,0 FROM dot_member_subscriptions m
 WHERE m.id=? AND m.subject_role='professional' AND m.package_key=? AND m.status='active' AND m.paid_through_at=?
 AND EXISTS(SELECT 1 FROM spc2_billing_event_cursors WHERE subscription_id=? AND event_id=? AND reversal_hold=0)
 AND NOT EXISTS(SELECT 1 FROM dot_member_credit_periods p WHERE p.membership_id=m.id AND p.period_start<>? AND p.period_end>? AND p.period_start<?)
 ON CONFLICT(membership_id,period_start) DO UPDATE SET period_end=excluded.period_end,renews_at=excluded.renews_at
 WHERE dot_member_credit_periods.included_units=excluded.included_units`)
  .bind('site-a:'+membershipId+':'+start,start,end,end,terms.included,membershipId,packageKey,end,subscriptionId,eventId,start,start,end);
}

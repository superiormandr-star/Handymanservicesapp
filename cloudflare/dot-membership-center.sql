-- Verified read projection. Only trusted subscription/credit writers populate these tables.
-- Never derive entitlement from successful checkout UI or an unverified provider callback.
CREATE TABLE IF NOT EXISTS dot_member_subscriptions (
 id TEXT PRIMARY KEY,
 subject_role TEXT NOT NULL CHECK(subject_role IN ('customer','contractor','professional','bids','business-management')),
 subject_id TEXT NOT NULL,
 package_key TEXT NOT NULL,
 package_label TEXT NOT NULL,
 monthly_cents INTEGER NOT NULL CHECK(monthly_cents>=0),
 status TEXT NOT NULL CHECK(status IN ('active','pending','past_due','suspended','canceled','expired')),
 next_billing_at INTEGER, paid_through_at INTEGER, verified_at INTEGER NOT NULL,
 benefits_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(benefits_json) AND json_type(benefits_json)='array'),
 credit_mode TEXT NOT NULL CHECK(credit_mode IN ('none','ledger','site_b','unknown')),
 allow_cancel INTEGER NOT NULL DEFAULT 0 CHECK(allow_cancel IN (0,1)),
 allow_resubscribe INTEGER NOT NULL DEFAULT 0 CHECK(allow_resubscribe IN (0,1)),
 allow_credit_purchase INTEGER NOT NULL DEFAULT 0 CHECK(allow_credit_purchase IN (0,1))
);
CREATE INDEX IF NOT EXISTS dot_member_subscriptions_owner ON dot_member_subscriptions(subject_role,subject_id);
CREATE TABLE IF NOT EXISTS dot_member_billing_records (
 id TEXT PRIMARY KEY,
 membership_id TEXT NOT NULL REFERENCES dot_member_subscriptions(id),
 event_key TEXT NOT NULL,
 posted_at INTEGER NOT NULL,
 amount_cents INTEGER NOT NULL,
 currency TEXT NOT NULL CHECK(length(currency)=3),
 status TEXT NOT NULL CHECK(status IN ('paid','refunded','partially_refunded','failed','pending')),
 receipt_ref TEXT,
 UNIQUE(membership_id,event_key)
);
CREATE INDEX IF NOT EXISTS dot_member_billing_by_membership ON dot_member_billing_records(membership_id,posted_at);
CREATE TABLE IF NOT EXISTS dot_member_credit_periods (
 id TEXT PRIMARY KEY,
 membership_id TEXT NOT NULL REFERENCES dot_member_subscriptions(id),
 period_start INTEGER NOT NULL,
 period_end INTEGER NOT NULL CHECK(period_end>period_start),
 renews_at INTEGER,
 included_units INTEGER CHECK(included_units>=0),
 purchased_units INTEGER CHECK(purchased_units>=0),
 UNIQUE(membership_id,period_start)
);
CREATE TABLE IF NOT EXISTS dot_member_credit_usage (
 id TEXT PRIMARY KEY,
 period_id TEXT NOT NULL REFERENCES dot_member_credit_periods(id),
 source TEXT NOT NULL CHECK(source IN ('included','purchased')),
 occurred_at INTEGER NOT NULL,
 quantity INTEGER NOT NULL CHECK(quantity>0),
 project_label TEXT NOT NULL,
 project_ref TEXT
);
CREATE INDEX IF NOT EXISTS dot_member_credit_usage_by_period ON dot_member_credit_usage(period_id,occurred_at);
-- Exact link from independently purchased subscription to its actual Site B paid cycle.
-- The API also checks the site board profile and canonical package key on all reads.
CREATE TABLE IF NOT EXISTS dot_member_site_b_cycles (
 membership_id TEXT NOT NULL REFERENCES dot_member_subscriptions(id),
 entitlement_id TEXT NOT NULL UNIQUE,
 PRIMARY KEY(membership_id,entitlement_id)
);

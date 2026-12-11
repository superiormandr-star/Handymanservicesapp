-- Staged renewal-only schema. Existing enrollment and subscription records are immutable.
CREATE TABLE IF NOT EXISTS spc2_subject_renewal_claims (
 id TEXT PRIMARY KEY,
 previous_subscription_id TEXT NOT NULL UNIQUE,
 previous_membership_id TEXT NOT NULL,
 membership_id TEXT NOT NULL UNIQUE CHECK(membership_id<>previous_membership_id),
 subject_role TEXT NOT NULL,
 subject_id TEXT NOT NULL,
 package_key TEXT NOT NULL,
 plan_id TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 CHECK((subject_role='customer' AND package_key='customer-membership') OR
  (subject_role='contractor' AND package_key IN ('contractor-contractor1','contractor-contractor2','contractor-contractor3')))
);
CREATE TABLE IF NOT EXISTS spc2_subject_renewal_dispatches (
 claim_id TEXT PRIMARY KEY REFERENCES spc2_subject_renewal_claims(id),
 reserved_at INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS spc2_renewal_dispatch_immutable_update BEFORE UPDATE ON spc2_subject_renewal_dispatches
BEGIN SELECT RAISE(ABORT,'Renewal dispatch is retained'); END;
CREATE TRIGGER IF NOT EXISTS spc2_renewal_dispatch_immutable_delete BEFORE DELETE ON spc2_subject_renewal_dispatches
BEGIN SELECT RAISE(ABORT,'Renewal dispatch is retained'); END;
CREATE TABLE IF NOT EXISTS spc2_subject_renewal_links (
 subscription_id TEXT PRIMARY KEY,
 claim_id TEXT NOT NULL UNIQUE REFERENCES spc2_subject_renewal_claims(id),
 created_at INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS spc2_renewal_claim_immutable_update BEFORE UPDATE ON spc2_subject_renewal_claims
BEGIN SELECT RAISE(ABORT,'Renewal claim is immutable'); END;
CREATE TRIGGER IF NOT EXISTS spc2_renewal_claim_immutable_delete BEFORE DELETE ON spc2_subject_renewal_claims
BEGIN SELECT RAISE(ABORT,'Renewal claim is retained'); END;
CREATE TRIGGER IF NOT EXISTS spc2_renewal_link_immutable_update BEFORE UPDATE ON spc2_subject_renewal_links
BEGIN SELECT RAISE(ABORT,'Renewal link is immutable'); END;
CREATE TRIGGER IF NOT EXISTS spc2_renewal_link_immutable_delete BEFORE DELETE ON spc2_subject_renewal_links
BEGIN SELECT RAISE(ABORT,'Renewal link is retained'); END;
CREATE TRIGGER IF NOT EXISTS spc2_renewal_link_exclude_existing BEFORE INSERT ON spc2_subject_renewal_links
WHEN EXISTS(SELECT 1 FROM spc2_subject_billing_subscriptions WHERE subscription_id=NEW.subscription_id)
 OR EXISTS(SELECT 1 FROM spc2_applications WHERE paypal_subscription_id=NEW.subscription_id)
BEGIN SELECT RAISE(ABORT,'Subscription assigned outside renewal'); END;
CREATE VIEW IF NOT EXISTS spc2_subject_subscription_generations AS
 SELECT s.subscription_id,e.id AS custom_id,e.membership_id,e.subject_role,e.subject_id,e.package_key,s.plan_id,NULL AS predecessor
 FROM spc2_subject_billing_subscriptions s JOIN spc2_subject_billing_enrollments e ON e.id=s.enrollment_id
 UNION ALL
 SELECT l.subscription_id,c.id,c.membership_id,c.subject_role,c.subject_id,c.package_key,c.plan_id,c.previous_subscription_id
 FROM spc2_subject_renewal_links l JOIN spc2_subject_renewal_claims c ON c.id=l.claim_id;

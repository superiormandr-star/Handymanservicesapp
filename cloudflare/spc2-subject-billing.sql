-- Additive D1 schema, alongside existing customer accounts and contractor profiles.
-- These records establish ownership, not a payment or member entitlement.
CREATE TABLE IF NOT EXISTS spc2_subject_billing_enrollments (
 id TEXT PRIMARY KEY,
 membership_id TEXT NOT NULL UNIQUE,
 subject_role TEXT NOT NULL,
 subject_id TEXT NOT NULL,
 package_key TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 UNIQUE(subject_role,subject_id,package_key),
 CHECK((subject_role='customer' AND package_key='customer-membership') OR
  (subject_role='contractor' AND package_key IN ('contractor-contractor1','contractor-contractor2','contractor-contractor3')) OR
  (subject_role='bids' AND package_key IN ('bids-monitor','bids-managed','bids-executive')) OR
  (subject_role='business-management' AND package_key='business-management-premium'))
);
CREATE TABLE IF NOT EXISTS spc2_subject_billing_subscriptions (
 subscription_id TEXT PRIMARY KEY,
 enrollment_id TEXT NOT NULL UNIQUE REFERENCES spc2_subject_billing_enrollments(id),
 plan_id TEXT NOT NULL,
 created_at INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS spc2_subject_billing_enrollment_no_update
BEFORE UPDATE ON spc2_subject_billing_enrollments
BEGIN SELECT RAISE(ABORT,'Billing enrollment is immutable'); END;
CREATE TRIGGER IF NOT EXISTS spc2_subject_billing_link_no_update
BEFORE UPDATE ON spc2_subject_billing_subscriptions
BEGIN SELECT RAISE(ABORT,'Subscription ownership is immutable'); END;
-- Existing professional subscriptions belong to a different namespace.
CREATE TRIGGER IF NOT EXISTS spc2_subject_billing_exclude_legacy
BEFORE INSERT ON spc2_subject_billing_subscriptions
WHEN EXISTS(SELECT 1 FROM spc2_applications WHERE paypal_subscription_id=NEW.subscription_id OR id=NEW.enrollment_id)
BEGIN SELECT RAISE(ABORT,'Already assigned to professional billing'); END;

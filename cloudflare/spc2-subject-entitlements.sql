-- Verified subject writer must fail closed if a second provider cycle overlaps for one customer.
-- Legacy/manual entitlement writers are not changed; both kinds are checked as potential overlaps.
CREATE TRIGGER IF NOT EXISTS spc2_subject_paid_customer_nonoverlap_insert
BEFORE INSERT ON dot_customer_entitlements
WHEN substr(NEW.id,1,10)='spc2-paid:' AND NEW.status='active' AND EXISTS(
 SELECT 1 FROM dot_customer_entitlements e WHERE e.customer_id=NEW.customer_id
 AND e.id<>NEW.id AND e.status='active' AND e.period_start<NEW.period_end AND e.period_end>NEW.period_start)
BEGIN SELECT RAISE(ABORT,'Overlapping active customer billing cycle'); END;
CREATE TRIGGER IF NOT EXISTS spc2_subject_paid_customer_nonoverlap_update
BEFORE UPDATE ON dot_customer_entitlements
WHEN substr(NEW.id,1,10)='spc2-paid:' AND NEW.status='active' AND EXISTS(
 SELECT 1 FROM dot_customer_entitlements e WHERE e.customer_id=NEW.customer_id
 AND e.id<>NEW.id AND e.status='active' AND e.period_start<NEW.period_end AND e.period_end>NEW.period_start)
BEGIN SELECT RAISE(ABORT,'Overlapping active customer billing cycle'); END;

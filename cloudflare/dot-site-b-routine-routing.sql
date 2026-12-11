-- Apply as one D1 transaction. With the Worker feature off only the existing owner path is used.
CREATE TABLE IF NOT EXISTS dot_site_b_routine_budget (
 day TEXT PRIMARY KEY, n INTEGER NOT NULL CHECK(n BETWEEN 1 AND 12)
);
DROP TRIGGER IF EXISTS dot_job_screening_guard;
CREATE TRIGGER IF NOT EXISTS dot_job_screening_guard BEFORE UPDATE ON dot_job_screening
BEGIN
 SELECT CASE WHEN OLD.state IN ('published','rejected') OR NEW.version<>OLD.version+1 OR NEW.account_id<>OLD.account_id OR NEW.job_id<>OLD.job_id
  THEN RAISE(ABORT,'Invalid screening revision') END;
 SELECT CASE WHEN NEW.state='published' AND ((NOT(NEW.last_actor='owner' AND NEW.last_action='publish') AND NOT(
    NEW.last_actor='manager' AND NEW.last_action='auto_route' AND OLD.state IN ('reviewed','membership_required') AND OLD.last_actor='manager'
    AND OLD.last_action IN ('assess','blocked_membership')
    AND COALESCE(json_extract(OLD.declared_json,'$.routineBoardConsent'),0)=1
    AND COALESCE(json_extract(OLD.assessment_json,'$.decision'),'hold')='paid'
    AND EXISTS(SELECT 1 FROM dot_contractor_board_jobs b JOIN spc2_jobs j ON j.id=b.job_id
      WHERE b.job_id=OLD.job_id AND j.industry='construction' AND b.tier=json_extract(NEW.assessment_json,'$.routineBoard')
      AND b.value_cents=json_extract(OLD.assessment_json,'$.projectCents')
      AND b.value_cents<=CASE b.tier WHEN 'contractor-contractor1' THEN 4000000 WHEN 'contractor-contractor2' THEN 20000000 WHEN 'contractor-contractor3' THEN 50000000 ELSE 0 END)
   )) OR OLD.state NOT IN ('reviewed','membership_required')
   OR COALESCE(json_extract(OLD.assessment_json,'$.decision'),'hold') NOT IN ('free','paid')
   OR NOT EXISTS(SELECT 1 FROM spc2_jobs j WHERE j.id=OLD.job_id AND j.status='pending_screening'))
  THEN RAISE(ABORT,'Owner approval and valid screening required') END;
 SELECT CASE WHEN NEW.state='published' AND json_extract(OLD.assessment_json,'$.decision')='free' AND
  (COALESCE(json_extract(OLD.assessment_json,'$.complexity'),'unknown')<>'basic'
   OR COALESCE(json_extract(OLD.assessment_json,'$.materialsSource'),'unknown') NOT IN ('customer','none')
   OR COALESCE(json_type(OLD.assessment_json,'$.laborCents'),'null')<>'integer'
   OR json_extract(OLD.assessment_json,'$.laborCents') NOT BETWEEN 1 AND 20000)
  THEN RAISE(ABORT,'Free access criteria not met') END;
 SELECT CASE WHEN NEW.state='published' AND json_extract(OLD.assessment_json,'$.decision')='paid'
   AND NOT EXISTS(SELECT 1 FROM dot_customer_entitlements m WHERE m.customer_id=OLD.account_id AND m.status='active' AND m.period_start<=unixepoch() AND m.period_end>unixepoch())
  THEN RAISE(ABORT,'Verified customer membership required') END;
END;

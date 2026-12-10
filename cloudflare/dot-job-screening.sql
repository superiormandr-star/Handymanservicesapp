-- Additive. All new submissions start private when the rollout flag is enabled.
CREATE TABLE IF NOT EXISTS dot_job_screening (
 job_id TEXT PRIMARY KEY REFERENCES spc2_jobs(id),
 account_id TEXT NOT NULL REFERENCES spc2_customer_accounts(id),
 state TEXT NOT NULL CHECK(state IN ('pending','reviewed','needs_info','membership_required','published','rejected','screening_failed')),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
 declared_json TEXT NOT NULL CHECK(json_valid(declared_json) AND json_type(declared_json)='object'),
 assessment_json TEXT CHECK(assessment_json IS NULL OR (json_valid(assessment_json) AND json_type(assessment_json)='object')),
 updated_at TEXT NOT NULL,
 last_actor TEXT NOT NULL CHECK(last_actor IN ('customer','owner','manager')),
 last_action TEXT NOT NULL,
 last_note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS dot_job_screening_pending ON dot_job_screening(state,updated_at);
CREATE INDEX IF NOT EXISTS dot_job_screening_account ON dot_job_screening(account_id,updated_at);
CREATE TABLE IF NOT EXISTS dot_job_screening_audit (
 job_id TEXT NOT NULL REFERENCES dot_job_screening(job_id),
 version INTEGER NOT NULL,
 at TEXT NOT NULL,
 actor TEXT NOT NULL,
 action TEXT NOT NULL,
 note TEXT NOT NULL,
 state TEXT NOT NULL,
 PRIMARY KEY(job_id,version)
);
CREATE TABLE IF NOT EXISTS dot_job_screening_claims (
 job_id TEXT PRIMARY KEY REFERENCES dot_job_screening(job_id),
 version INTEGER NOT NULL, token TEXT NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS dot_job_screening_initialize AFTER INSERT ON dot_job_screening
BEGIN
 INSERT INTO dot_job_screening_audit VALUES(NEW.job_id,NEW.version,NEW.updated_at,NEW.last_actor,NEW.last_action,NEW.last_note,NEW.state);
END;
CREATE TRIGGER IF NOT EXISTS dot_job_screening_guard BEFORE UPDATE ON dot_job_screening
BEGIN
 SELECT CASE WHEN OLD.state IN ('published','rejected') OR NEW.version<>OLD.version+1 OR NEW.account_id<>OLD.account_id OR NEW.job_id<>OLD.job_id
  THEN RAISE(ABORT,'Invalid screening revision') END;
 SELECT CASE WHEN NEW.state='published' AND (NEW.last_actor<>'owner' OR NEW.last_action<>'publish' OR OLD.state NOT IN ('reviewed','membership_required')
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
CREATE TRIGGER IF NOT EXISTS dot_job_screening_transition AFTER UPDATE ON dot_job_screening
BEGIN
 INSERT INTO dot_job_screening_audit VALUES(NEW.job_id,NEW.version,NEW.updated_at,NEW.last_actor,NEW.last_action,NEW.last_note,NEW.state);
 UPDATE spc2_jobs SET status=CASE WHEN NEW.state='published' THEN 'open' ELSE 'closed' END,updated_at=NEW.updated_at
  WHERE id=NEW.job_id AND status='pending_screening' AND NEW.state IN ('published','rejected');
END;

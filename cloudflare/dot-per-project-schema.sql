-- Separate Bids service. Never use customer posting or professional subscription entitlements here.
CREATE TABLE IF NOT EXISTS spc2_dot_per_project_requests (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES spc2_customer_accounts(id),
  submission_id TEXT NOT NULL,
  title TEXT NOT NULL,
  location TEXT NOT NULL,
  scope TEXT NOT NULL,
  bid_due_date TEXT,
  project_value_cents INTEGER NOT NULL CHECK(project_value_cents BETWEEN 1 AND 99999999999),
  upfront_cents INTEGER NOT NULL CHECK(upfront_cents = (project_value_cents + 50) / 100),
  contingent_fee_estimate_cents INTEGER NOT NULL CHECK(contingent_fee_estimate_cents = upfront_cents),
  awarded_value_cents INTEGER CHECK(awarded_value_cents BETWEEN 1 AND 99999999999),
  verification_reference TEXT,
  status TEXT NOT NULL DEFAULT 'requested' CHECK(status IN ('requested','withdrawn','in-progress','awarded','not-awarded')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(customer_id, submission_id),
  CHECK((status='awarded')=(awarded_value_cents IS NOT NULL)),
  CHECK((status IN ('in-progress','awarded','not-awarded'))=(verification_reference IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS spc2_dot_per_project_customer
  ON spc2_dot_per_project_requests(customer_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS spc2_dot_per_project_status
  ON spc2_dot_per_project_requests(status,updated_at DESC);
CREATE TABLE IF NOT EXISTS spc2_dot_per_project_fees (
  request_id TEXT NOT NULL REFERENCES spc2_dot_per_project_requests(id),
  kind TEXT NOT NULL CHECK(kind IN ('upfront','contingent')),
  amount_cents INTEGER NOT NULL CHECK(amount_cents >= 0),
  state TEXT NOT NULL CHECK(state IN ('calculated','conditional','not-applicable')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY(request_id,kind)
);
CREATE TABLE IF NOT EXISTS spc2_dot_per_project_activity (
  request_id TEXT NOT NULL REFERENCES spc2_dot_per_project_requests(id),
  status TEXT NOT NULL CHECK(status IN ('requested','withdrawn','in-progress','awarded','not-awarded')),
  verification_reference TEXT,
  occurred_at TEXT NOT NULL,
  PRIMARY KEY(request_id,status)
);
CREATE TRIGGER IF NOT EXISTS spc2_dot_per_project_start AFTER INSERT ON spc2_dot_per_project_requests
BEGIN
  INSERT INTO spc2_dot_per_project_fees VALUES(NEW.id,'upfront',NEW.upfront_cents,'calculated',NEW.created_at);
  INSERT INTO spc2_dot_per_project_fees VALUES(NEW.id,'contingent',NEW.contingent_fee_estimate_cents,'conditional',NEW.created_at);
  INSERT INTO spc2_dot_per_project_activity VALUES(NEW.id,'requested',NULL,NEW.created_at);
END;
CREATE TRIGGER IF NOT EXISTS spc2_dot_per_project_validate_transition BEFORE UPDATE OF status ON spc2_dot_per_project_requests
WHEN OLD.status != NEW.status AND NOT (
  (OLD.status='requested' AND NEW.status IN ('in-progress','withdrawn')) OR
  (OLD.status='in-progress' AND NEW.status IN ('awarded','not-awarded'))
)
BEGIN
  SELECT RAISE(ABORT,'Invalid project transition');
END;
CREATE TRIGGER IF NOT EXISTS spc2_dot_per_project_transition AFTER UPDATE OF status ON spc2_dot_per_project_requests
WHEN OLD.status != NEW.status
BEGIN
  INSERT INTO spc2_dot_per_project_activity VALUES(NEW.id,NEW.status,NEW.verification_reference,NEW.updated_at);
  UPDATE spc2_dot_per_project_fees
     SET state='not-applicable',amount_cents=0,updated_at=NEW.updated_at
   WHERE request_id=NEW.id AND (NEW.status='withdrawn' OR (kind='contingent' AND NEW.status='not-awarded'));
  UPDATE spc2_dot_per_project_fees
     SET state='calculated',amount_cents=(NEW.awarded_value_cents+50)/100,updated_at=NEW.updated_at
   WHERE request_id=NEW.id AND kind='contingent' AND NEW.status='awarded';
END;

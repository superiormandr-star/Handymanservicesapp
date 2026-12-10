-- Additive Site B tables; no payment, legacy or private-AI tables are modified.
CREATE TABLE IF NOT EXISTS dot_contractor_profiles (
  id TEXT PRIMARY KEY, key_hash TEXT NOT NULL UNIQUE, business TEXT NOT NULL,
  email TEXT NOT NULL, license_no TEXT NOT NULL, review_state TEXT NOT NULL DEFAULT 'pending'
    CHECK(review_state IN ('pending','approved','rejected')),
  license_until INTEGER, license_scopes TEXT, review_note TEXT, reviewed_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS dot_contractor_entitlements (
  id TEXT PRIMARY KEY, contractor_id TEXT NOT NULL REFERENCES dot_contractor_profiles(id),
  tier TEXT NOT NULL CHECK(tier IN ('contractor-contractor1','contractor-contractor2','contractor-contractor3')),
  period_start INTEGER NOT NULL, period_end INTEGER NOT NULL CHECK(period_end>period_start),
  status TEXT NOT NULL CHECK(status IN ('active','revoked')),
  UNIQUE(contractor_id,tier,period_start)
);
CREATE INDEX IF NOT EXISTS dot_contractor_entitlement_window ON dot_contractor_entitlements(contractor_id,tier,status,period_end);
-- Prevent overlapping active periods from opening multiple same-tier allowances.
CREATE TRIGGER IF NOT EXISTS dot_contractor_entitlement_insert BEFORE INSERT ON dot_contractor_entitlements
WHEN NEW.status='active' AND EXISTS (
  SELECT 1 FROM dot_contractor_entitlements e WHERE e.id<>NEW.id AND e.contractor_id=NEW.contractor_id AND e.tier=NEW.tier
  AND e.status='active' AND e.period_start<NEW.period_end AND e.period_end>NEW.period_start
)
BEGIN
 SELECT RAISE(ABORT,'Overlapping active entitlement period');
END;
CREATE TRIGGER IF NOT EXISTS dot_contractor_entitlement_update BEFORE UPDATE ON dot_contractor_entitlements
WHEN NEW.status='active' AND EXISTS (
  SELECT 1 FROM dot_contractor_entitlements e WHERE e.id<>OLD.id AND e.contractor_id=NEW.contractor_id AND e.tier=NEW.tier
  AND e.status='active' AND e.period_start<NEW.period_end AND e.period_end>NEW.period_start
)
BEGIN
 SELECT RAISE(ABORT,'Overlapping active entitlement period');
END;
CREATE TRIGGER IF NOT EXISTS dot_contractor_entitlement_identity BEFORE UPDATE ON dot_contractor_entitlements
WHEN NEW.id<>OLD.id OR NEW.contractor_id<>OLD.contractor_id OR NEW.tier<>OLD.tier OR NEW.period_start<>OLD.period_start
BEGIN
 SELECT RAISE(ABORT,'Cannot reassign a verified period');
END;
CREATE TABLE IF NOT EXISTS dot_contractor_board_jobs (
  job_id TEXT PRIMARY KEY REFERENCES spc2_jobs(id),
  tier TEXT NOT NULL CHECK(tier IN ('contractor-contractor1','contractor-contractor2','contractor-contractor3')),
  public_title TEXT NOT NULL, public_city TEXT NOT NULL, public_scope TEXT NOT NULL,
  license_scope TEXT NOT NULL, value_cents INTEGER NOT NULL CHECK(value_cents>0), routed_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS dot_contractor_board_exact ON dot_contractor_board_jobs(tier,routed_at);
CREATE TABLE IF NOT EXISTS dot_contractor_estimates (
  id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES dot_contractor_board_jobs(job_id),
  contractor_id TEXT NOT NULL REFERENCES dot_contractor_profiles(id),
  entitlement_id TEXT NOT NULL REFERENCES dot_contractor_entitlements(id),
  total_cents INTEGER NOT NULL CHECK(total_cents>0), scope TEXT NOT NULL, materials TEXT NOT NULL,
  signed_by TEXT NOT NULL, line_items TEXT NOT NULL, business_name TEXT NOT NULL,
  worksheet_json TEXT NOT NULL DEFAULT '[]', schedule TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL, UNIQUE(job_id,contractor_id)
);
CREATE INDEX IF NOT EXISTS dot_contractor_period_usage ON dot_contractor_estimates(entitlement_id);
CREATE TABLE IF NOT EXISTS dot_contractor_selections (
  job_id TEXT PRIMARY KEY REFERENCES dot_contractor_board_jobs(job_id),
  estimate_id TEXT NOT NULL UNIQUE REFERENCES dot_contractor_estimates(id),
  selected_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS dot_contractor_ratings (
  job_id TEXT PRIMARY KEY REFERENCES dot_contractor_selections(job_id),
  stars INTEGER NOT NULL CHECK(stars BETWEEN 1 AND 5), created_at INTEGER NOT NULL
);

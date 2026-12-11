CREATE TABLE IF NOT EXISTS dot_site_a_board_jobs (
 job_id TEXT PRIMARY KEY REFERENCES spc2_jobs(id),
 tier TEXT NOT NULL CHECK(tier IN ('construction-professional','construction-elite')),
 public_title TEXT NOT NULL, public_city TEXT NOT NULL, public_scope TEXT NOT NULL,
 value_cents INTEGER NOT NULL CHECK(value_cents>0 AND value_cents<=CASE tier WHEN 'construction-professional' THEN 500000 ELSE 1500000 END),
 routed_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS dot_site_a_exact_board ON dot_site_a_board_jobs(tier,routed_at);
CREATE TABLE IF NOT EXISTS dot_site_a_estimates (
 id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES dot_site_a_board_jobs(job_id),
 professional_id TEXT NOT NULL REFERENCES spc2_applications(id),
 period_id TEXT NOT NULL REFERENCES dot_member_credit_periods(id),
 amount_cents INTEGER NOT NULL CHECK(amount_cents>0), scope TEXT NOT NULL,
 materials TEXT NOT NULL, signature TEXT NOT NULL,
 created_at INTEGER NOT NULL, UNIQUE(job_id,professional_id)
);
CREATE TABLE IF NOT EXISTS dot_site_a_selections (
 job_id TEXT PRIMARY KEY REFERENCES dot_site_a_board_jobs(job_id),
 estimate_id TEXT NOT NULL UNIQUE REFERENCES dot_site_a_estimates(id),
 selected_at INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS dot_site_a_estimate_credit AFTER INSERT ON dot_site_a_estimates
BEGIN
 INSERT INTO dot_member_credit_usage(id,period_id,source,occurred_at,quantity,project_label,project_ref)
 SELECT 'site-a-estimate:'||NEW.id,NEW.period_id,'included',NEW.created_at,1,public_title,NEW.job_id
 FROM dot_site_a_board_jobs WHERE job_id=NEW.job_id;
END;
-- Keep Site A, Site B and the operations approval lane mutually exclusive.
CREATE TRIGGER IF NOT EXISTS dot_site_a_board_exclusive BEFORE INSERT ON dot_site_a_board_jobs
WHEN EXISTS(SELECT 1 FROM dot_contractor_board_jobs WHERE job_id=NEW.job_id)
BEGIN SELECT RAISE(ABORT,'Job already assigned to Site B'); END;
CREATE TRIGGER IF NOT EXISTS dot_site_b_board_excludes_a BEFORE INSERT ON dot_contractor_board_jobs
WHEN EXISTS(SELECT 1 FROM dot_site_a_board_jobs WHERE job_id=NEW.job_id)
BEGIN SELECT RAISE(ABORT,'Job already assigned to Site A'); END;

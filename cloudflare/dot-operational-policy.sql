CREATE TABLE IF NOT EXISTS dot_operational_acceptance (
 kind TEXT NOT NULL CHECK(kind IN ('job','estimate')),
 record_id TEXT NOT NULL, policy_version TEXT NOT NULL, accepted_at TEXT NOT NULL,
 PRIMARY KEY(kind,record_id)
);
CREATE TABLE IF NOT EXISTS dot_site_b_fourth_estimates (
 job_id TEXT PRIMARY KEY REFERENCES dot_contractor_board_jobs(job_id),
 approved_at TEXT NOT NULL,
 policy_version TEXT NOT NULL
);

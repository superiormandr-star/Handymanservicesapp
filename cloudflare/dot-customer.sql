-- Existing deployed customer attachment model; idempotent schema for isolated previews.
CREATE TABLE IF NOT EXISTS spc2_customer_accounts (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS spc2_customer_account_jobs (
 customer_id TEXT NOT NULL REFERENCES spc2_customer_accounts(id),
 job_id TEXT PRIMARY KEY REFERENCES spc2_jobs(id),
 encrypted_job_key TEXT NOT NULL, nonce TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS spc2_customer_account_jobs_recent
  ON spc2_customer_account_jobs(customer_id, created_at DESC);

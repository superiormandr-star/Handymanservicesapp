-- Owner-only manual onboarding intake. This table stores no payment or activation states.
CREATE TABLE IF NOT EXISTS spc2_business_management_intake (
  id TEXT PRIMARY KEY,
  business TEXT NOT NULL,
  requested_scope TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','reviewed','closed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS spc2_business_management_intake_updated
ON spc2_business_management_intake(updated_at DESC,id DESC);

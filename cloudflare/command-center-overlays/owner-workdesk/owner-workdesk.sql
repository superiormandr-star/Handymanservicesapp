CREATE TABLE IF NOT EXISTS owner_workdesk_drafts (
  id TEXT PRIMARY KEY,
  source_key TEXT NOT NULL UNIQUE,
  recipient TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  context TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected')),
  revision INTEGER NOT NULL CHECK(revision >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  decided_at TEXT
);
CREATE INDEX IF NOT EXISTS owner_workdesk_queue ON owner_workdesk_drafts(status, updated_at DESC);

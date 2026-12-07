CREATE TABLE IF NOT EXISTS spc2_manager_leads (
 id TEXT PRIMARY KEY, business TEXT NOT NULL, dedupe_key TEXT NOT NULL UNIQUE,
 name TEXT NOT NULL, contact TEXT, contact_verified INTEGER NOT NULL DEFAULT 0,
 location TEXT NOT NULL, description TEXT NOT NULL, value_cents INTEGER,
 source TEXT NOT NULL, discovered_at TEXT NOT NULL, status TEXT NOT NULL,
 follow_up TEXT, notes TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS spc2_manager_materials (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, specification TEXT NOT NULL, unit TEXT NOT NULL,
 supplier TEXT NOT NULL, location TEXT NOT NULL, source_url TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS spc2_manager_prices (
 id TEXT PRIMARY KEY, material_id TEXT NOT NULL REFERENCES spc2_manager_materials(id),
 unit_cents INTEGER, delivery_cents INTEGER, minimum_order REAL, availability TEXT NOT NULL,
 provenance TEXT NOT NULL CHECK(provenance IN ('verified','historical','estimated','unavailable')),
 evidence TEXT, verified_on TEXT, expires_on TEXT, recorded_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS spc2_manager_prices_lookup ON spc2_manager_prices(material_id, recorded_at DESC);
CREATE TABLE IF NOT EXISTS spc2_manager_entitlements (
 account_id TEXT PRIMARY KEY REFERENCES spc2_applications(id),
 service TEXT NOT NULL CHECK(service IN ('small-business','premium','public-works','enterprise-clerk')),
 monthly_allowance INTEGER NOT NULL CHECK(monthly_allowance >= 0),
 maximum_cents INTEGER NOT NULL CHECK(maximum_cents >= 0),
 winning_fee_bps INTEGER NOT NULL DEFAULT 100 CHECK(winning_fee_bps BETWEEN 0 AND 10000)
);
CREATE TABLE IF NOT EXISTS spc2_manager_estimates (
 account_id TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL,
 service TEXT NOT NULL, record TEXT NOT NULL, created_at TEXT NOT NULL,
 PRIMARY KEY(account_id,id,revision)
);
CREATE INDEX IF NOT EXISTS spc2_manager_estimate_usage ON spc2_manager_estimates(account_id,created_at) WHERE revision=1;
CREATE TABLE IF NOT EXISTS spc2_manager_documents (
 account_id TEXT NOT NULL, id TEXT NOT NULL, estimate_id TEXT NOT NULL,
 revision INTEGER NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('invoice','proposal')),
 created_at TEXT NOT NULL, PRIMARY KEY(account_id,id),
 UNIQUE(account_id,estimate_id,revision,kind),
 FOREIGN KEY(account_id,estimate_id,revision) REFERENCES spc2_manager_estimates(account_id,id,revision)
);
CREATE TABLE IF NOT EXISTS spc2_manager_bids (
 account_id TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL, report TEXT NOT NULL,
 created_at TEXT NOT NULL, PRIMARY KEY(account_id,id)
);
CREATE TABLE IF NOT EXISTS spc2_manager_capacity (
 id INTEGER PRIMARY KEY CHECK(id=1), account_limit INTEGER NOT NULL CHECK(account_limit BETWEEN 0 AND 10),
 workload_limit INTEGER NOT NULL CHECK(workload_limit >= 0)
);
INSERT OR IGNORE INTO spc2_manager_capacity VALUES(1,10,0);
CREATE TABLE IF NOT EXISTS spc2_manager_assignments (
 account_id TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL, workload TEXT NOT NULL,
 weight INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('active','waiting','closed')),
 created_at TEXT NOT NULL, PRIMARY KEY(account_id,id)
);
CREATE TABLE IF NOT EXISTS spc2_manager_conversation (
 account_id TEXT NOT NULL, mode TEXT NOT NULL CHECK(mode IN ('personal','business')),
 id TEXT PRIMARY KEY, prompt TEXT NOT NULL, reply TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS spc2_manager_conversation_scope ON spc2_manager_conversation(account_id,mode,created_at DESC);
CREATE TABLE IF NOT EXISTS spc2_manager_memory (
 account_id TEXT NOT NULL, mode TEXT NOT NULL CHECK(mode IN ('personal','business')),
 id TEXT PRIMARY KEY, note TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS spc2_manager_memory_scope ON spc2_manager_memory(account_id,mode,created_at DESC);
CREATE TABLE IF NOT EXISTS spc2_manager_tasks (
 account_id TEXT NOT NULL, id TEXT NOT NULL, bid_id TEXT,
 kind TEXT NOT NULL, title TEXT NOT NULL, details TEXT NOT NULL, due_at TEXT,
 urgent INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL,
 PRIMARY KEY(account_id,id), FOREIGN KEY(account_id,bid_id) REFERENCES spc2_manager_bids(account_id,id)
);
CREATE INDEX IF NOT EXISTS spc2_manager_task_scope ON spc2_manager_tasks(account_id,status,due_at);
CREATE TABLE IF NOT EXISTS spc2_manager_ratings (
 id TEXT PRIMARY KEY, account_id TEXT NOT NULL, estimate_id TEXT NOT NULL, revision INTEGER NOT NULL,
 access_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, expires_at TEXT NOT NULL,
 stars INTEGER CHECK(stars BETWEEN 1 AND 5), comment TEXT, submitted_at TEXT,
 UNIQUE(account_id,estimate_id,revision),
 FOREIGN KEY(account_id,estimate_id,revision) REFERENCES spc2_manager_estimates(account_id,id,revision)
);
-- Additive only: no default cap and no change to existing memberships.
CREATE TABLE IF NOT EXISTS spc2_manager_chat_allowances (
  account_id TEXT PRIMARY KEY REFERENCES spc2_applications(id),
  monthly_messages INTEGER NOT NULL CHECK(monthly_messages >= 0)
);
CREATE TABLE IF NOT EXISTS spc2_manager_chat_usage (
  account_id TEXT NOT NULL REFERENCES spc2_applications(id),
  month_utc TEXT NOT NULL,
  used INTEGER NOT NULL CHECK(used >= 0),
  PRIMARY KEY(account_id, month_utc)
);

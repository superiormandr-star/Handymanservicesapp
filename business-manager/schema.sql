CREATE TABLE IF NOT EXISTS business_manager_messages (
  id INTEGER PRIMARY KEY,
  source TEXT NOT NULL,
  prompt TEXT NOT NULL,
  reply TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS business_manager_memory (
  id INTEGER PRIMARY KEY,
  note TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS business_manager_reminders (
  id INTEGER PRIMARY KEY,
  note TEXT NOT NULL,
  due_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE TABLE IF NOT EXISTS business_manager_approvals (
  id INTEGER PRIMARY KEY,
  draft TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decision TEXT CHECK(decision IN ('approved', 'rejected')),
  decided_at TEXT
);
CREATE TABLE IF NOT EXISTS business_manager_calls (
  call_sid TEXT PRIMARY KEY,
  caller TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS business_manager_operations (
  id INTEGER PRIMARY KEY CHECK(id=1),
  observed_at TEXT NOT NULL,
  report TEXT NOT NULL
);

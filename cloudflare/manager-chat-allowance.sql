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

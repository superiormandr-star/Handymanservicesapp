-- Additive D1 migration. Stores only a bounded aggregate snapshot per Pacific operating date.
CREATE TABLE IF NOT EXISTS dot_daily_operations (
  operational_date TEXT PRIMARY KEY CHECK (length(operational_date)=10),
  checked_at TEXT NOT NULL CHECK (length(checked_at)=24),
  alerts_json TEXT NOT NULL CHECK (json_valid(alerts_json) AND json_type(alerts_json)='array' AND length(alerts_json)<=8192),
  unavailable_sources_json TEXT NOT NULL CHECK (json_valid(unavailable_sources_json) AND json_type(unavailable_sources_json)='array' AND length(unavailable_sources_json)<=1024)
) WITHOUT ROWID;

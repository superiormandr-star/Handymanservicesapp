-- Central index of existing authoritative records, not duplicate business data.
CREATE TABLE IF NOT EXISTS spc2_master_records (
 id TEXT PRIMARY KEY,
 category TEXT NOT NULL,
 division TEXT NOT NULL,
 source_type TEXT NOT NULL,
 source_id TEXT NOT NULL,
 title TEXT NOT NULL,
 status TEXT NOT NULL,
 customer_id TEXT,
 professional_id TEXT,
 project_id TEXT,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL CHECK(updated_at>=created_at),
 UNIQUE(source_type,source_id)
);
CREATE INDEX IF NOT EXISTS spc2_master_date ON spc2_master_records(category,division,created_at);
CREATE INDEX IF NOT EXISTS spc2_master_project ON spc2_master_records(project_id);
CREATE TABLE IF NOT EXISTS spc2_master_revisions (
 id TEXT PRIMARY KEY,
 record_id TEXT NOT NULL REFERENCES spc2_master_records(id),
 revision INTEGER NOT NULL CHECK(revision>0),
 actor_id TEXT NOT NULL,
 occurred_at INTEGER NOT NULL,
 summary TEXT NOT NULL,
 UNIQUE(record_id,revision)
);
CREATE TRIGGER IF NOT EXISTS spc2_master_revision_no_update BEFORE UPDATE ON spc2_master_revisions BEGIN SELECT RAISE(ABORT,'Revision history is append-only'); END;
CREATE TRIGGER IF NOT EXISTS spc2_master_revision_no_delete BEFORE DELETE ON spc2_master_revisions BEGIN SELECT RAISE(ABORT,'Revision history is append-only'); END;
CREATE TRIGGER IF NOT EXISTS spc2_master_identity_immutable BEFORE UPDATE OF id,source_type,source_id,created_at ON spc2_master_records BEGIN SELECT RAISE(ABORT,'Record identity is immutable'); END;
CREATE TABLE IF NOT EXISTS spc2_master_attachments (
 id TEXT PRIMARY KEY,
 record_id TEXT NOT NULL REFERENCES spc2_master_records(id),
 source_ref TEXT NOT NULL,
 label TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 UNIQUE(record_id,source_ref)
);

-- Additive, Site A and Automotive only. No contact details or access keys are copied.
CREATE TABLE IF NOT EXISTS dot_division_estimate_feedback (
 id TEXT PRIMARY KEY,
 estimate_id TEXT NOT NULL REFERENCES spc2_bids(id),
 role TEXT NOT NULL CHECK(role IN ('customer','professional')),
 kind TEXT NOT NULL CHECK(kind IN ('comment','complaint','clarification')),
 body TEXT NOT NULL CHECK(length(body) BETWEEN 3 AND 1000),
 request_id TEXT NOT NULL,
 created_at TEXT NOT NULL,
 UNIQUE(estimate_id,role,request_id)
);
CREATE INDEX IF NOT EXISTS dot_division_estimate_feedback_estimate ON dot_division_estimate_feedback(estimate_id,created_at,id);
CREATE INDEX IF NOT EXISTS dot_division_estimate_feedback_complaints ON dot_division_estimate_feedback(kind,created_at,id);
CREATE TABLE IF NOT EXISTS dot_division_estimate_feedback_review_events (
 feedback_id TEXT NOT NULL REFERENCES dot_division_estimate_feedback(id),
 state TEXT NOT NULL CHECK(state IN ('reviewed','resolved')),
 created_at TEXT NOT NULL,
 PRIMARY KEY(feedback_id,state)
);
CREATE TRIGGER IF NOT EXISTS dot_division_estimate_feedback_no_update BEFORE UPDATE ON dot_division_estimate_feedback
BEGIN SELECT RAISE(ABORT,'Feedback records are append-only'); END;
CREATE TRIGGER IF NOT EXISTS dot_division_estimate_feedback_no_delete BEFORE DELETE ON dot_division_estimate_feedback
BEGIN SELECT RAISE(ABORT,'Feedback records are append-only'); END;
CREATE TRIGGER IF NOT EXISTS dot_division_estimate_feedback_review_no_update BEFORE UPDATE ON dot_division_estimate_feedback_review_events
BEGIN SELECT RAISE(ABORT,'Review records are append-only'); END;
CREATE TRIGGER IF NOT EXISTS dot_division_estimate_feedback_review_no_delete BEFORE DELETE ON dot_division_estimate_feedback_review_events
BEGIN SELECT RAISE(ABORT,'Review records are append-only'); END;

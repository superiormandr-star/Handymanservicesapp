-- Additions only. Turn off DOT_DIVISION_SELECTION to close the feature without changing data.
CREATE TABLE IF NOT EXISTS dot_division_selection_routes (
 job_id TEXT PRIMARY KEY REFERENCES spc2_jobs(id),
 division TEXT NOT NULL CHECK(division IN ('site-a','automotive')),
 routed_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS dot_division_fourth_estimates (
 job_id TEXT PRIMARY KEY REFERENCES dot_division_selection_routes(job_id),
 approved_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS dot_division_selections (
 job_id TEXT PRIMARY KEY REFERENCES dot_division_selection_routes(job_id),
 bid_id TEXT NOT NULL UNIQUE REFERENCES spc2_bids(id),
 selected_at TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS dot_division_selection_guard BEFORE INSERT ON dot_division_selections
BEGIN
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM spc2_bids q JOIN spc2_jobs j ON j.id=q.job_id
  WHERE q.id=NEW.bid_id AND q.job_id=NEW.job_id AND q.status='verified' AND q.verified_at IS NOT NULL AND j.status='open'
  AND NOT EXISTS(SELECT 1 FROM spc2_bids s WHERE s.job_id=q.job_id AND s.status='selected')
  AND NOT EXISTS(SELECT 1 FROM dot_contractor_board_jobs b WHERE b.job_id=q.job_id)
 ) THEN RAISE(ABORT,'Unavailable estimate') END;
END;
CREATE TRIGGER IF NOT EXISTS dot_division_selection_publish AFTER INSERT ON dot_division_selections
BEGIN
 UPDATE spc2_bids SET status='selected' WHERE id=NEW.bid_id AND job_id=NEW.job_id AND status='verified';
 UPDATE spc2_jobs SET status='selected',updated_at=NEW.selected_at WHERE id=NEW.job_id AND status='open';
END;
CREATE TRIGGER IF NOT EXISTS dot_division_selection_immutable BEFORE UPDATE ON dot_division_selections
BEGIN SELECT RAISE(ABORT,'Selection records are immutable'); END;
CREATE TRIGGER IF NOT EXISTS dot_division_selection_retain BEFORE DELETE ON dot_division_selections
BEGIN SELECT RAISE(ABORT,'Selection records are immutable'); END;
-- Once a job is explicitly routed into this lane, a future verified-bid writer
-- cannot exceed the customer cap or deliver another verified bid after selection.
CREATE TRIGGER IF NOT EXISTS dot_division_verified_bid_insert BEFORE INSERT ON spc2_bids
WHEN NEW.status='verified' AND EXISTS(SELECT 1 FROM dot_division_selection_routes r WHERE r.job_id=NEW.job_id)
BEGIN
 SELECT CASE WHEN NEW.verified_at IS NULL OR NOT EXISTS(
   SELECT 1 FROM spc2_jobs j WHERE j.id=NEW.job_id AND j.status='open'
   AND (SELECT COUNT(*) FROM spc2_bids q WHERE q.job_id=j.id AND q.verified_at IS NOT NULL AND q.status IN ('verified','selected','declined'))
   < j.bid_limit + CASE WHEN j.bid_limit=3 AND EXISTS(SELECT 1 FROM dot_division_fourth_estimates f WHERE f.job_id=j.id) THEN 1 ELSE 0 END
 ) THEN RAISE(ABORT,'No verified estimate slot') END;
END;
CREATE TRIGGER IF NOT EXISTS dot_division_verified_bid_update BEFORE UPDATE OF status,verified_at ON spc2_bids
WHEN NEW.status='verified' AND (OLD.status<>'verified' OR OLD.verified_at IS NULL)
 AND EXISTS(SELECT 1 FROM dot_division_selection_routes r WHERE r.job_id=NEW.job_id)
BEGIN
 SELECT CASE WHEN NEW.verified_at IS NULL OR NOT EXISTS(
   SELECT 1 FROM spc2_jobs j WHERE j.id=NEW.job_id AND j.status='open'
   AND (SELECT COUNT(*) FROM spc2_bids q WHERE q.job_id=j.id AND q.id<>OLD.id AND q.verified_at IS NOT NULL
     AND q.status IN ('verified','selected','declined'))
   < j.bid_limit + CASE WHEN j.bid_limit=3 AND EXISTS(SELECT 1 FROM dot_division_fourth_estimates f WHERE f.job_id=j.id) THEN 1 ELSE 0 END
 ) THEN RAISE(ABORT,'No verified estimate slot') END;
END;

-- Additive identity-only storage. No member, payment, entitlement, or service writes.
CREATE TABLE IF NOT EXISTS dot_service_purchasers (
 id TEXT PRIMARY KEY,
 key_hash TEXT NOT NULL UNIQUE,
 role TEXT NOT NULL CHECK(role IN ('bids','business-management')),
 package_key TEXT NOT NULL,
 business TEXT NOT NULL CHECK(length(business) BETWEEN 2 AND 120),
 requested_scope TEXT,
 state TEXT NOT NULL CHECK(state IN ('invited','submitted','approved','rejected','revoked')),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
 invited_at INTEGER NOT NULL CHECK(invited_at>0),
 expires_at INTEGER NOT NULL CHECK(expires_at>invited_at),
 changed_at INTEGER NOT NULL CHECK(changed_at>=invited_at),
 CHECK ((role='bids' AND package_key IN ('bids-monitor','bids-managed','bids-executive'))
  OR (role='business-management' AND package_key='business-management-premium')),
 CHECK (state NOT IN ('submitted','approved','rejected') OR (requested_scope IS NOT NULL AND length(requested_scope) BETWEEN 5 AND 1000))
);
CREATE TABLE IF NOT EXISTS dot_service_purchaser_events (
 purchaser_id TEXT NOT NULL REFERENCES dot_service_purchasers(id),
 version INTEGER NOT NULL,
 state TEXT NOT NULL,
 actor TEXT NOT NULL CHECK(actor IN ('owner','purchaser')),
 at INTEGER NOT NULL,
 PRIMARY KEY(purchaser_id,version)
);
CREATE TRIGGER IF NOT EXISTS dot_service_purchaser_initial BEFORE INSERT ON dot_service_purchasers
WHEN NEW.state<>'invited' OR NEW.version<>1 OR NEW.requested_scope IS NOT NULL
BEGIN SELECT RAISE(ABORT,'Only a new invitation can create a purchaser'); END;
CREATE TRIGGER IF NOT EXISTS dot_service_purchaser_guard BEFORE UPDATE ON dot_service_purchasers
WHEN NEW.id<>OLD.id OR NEW.key_hash<>OLD.key_hash OR NEW.role<>OLD.role OR NEW.package_key<>OLD.package_key OR NEW.business<>OLD.business
 OR NEW.invited_at<>OLD.invited_at OR NEW.expires_at<>OLD.expires_at OR NEW.version<>OLD.version+1 OR NEW.changed_at<OLD.changed_at
 OR (NEW.state<>'submitted' AND NEW.requested_scope IS NOT OLD.requested_scope)
 OR NOT (
   (OLD.state='invited' AND NEW.state='submitted' AND NEW.changed_at<OLD.expires_at)
   OR (OLD.state='submitted' AND NEW.state IN ('approved','rejected'))
   OR (OLD.state IN ('invited','submitted','approved') AND NEW.state='revoked')
 )
BEGIN SELECT RAISE(ABORT,'Invalid purchaser identity transition'); END;
CREATE TRIGGER IF NOT EXISTS dot_service_purchaser_start AFTER INSERT ON dot_service_purchasers
BEGIN INSERT INTO dot_service_purchaser_events VALUES (NEW.id,NEW.version,NEW.state,'owner',NEW.changed_at); END;
CREATE TRIGGER IF NOT EXISTS dot_service_purchaser_audit AFTER UPDATE ON dot_service_purchasers
BEGIN
 INSERT INTO dot_service_purchaser_events VALUES
 (NEW.id,NEW.version,NEW.state,CASE NEW.state WHEN 'submitted' THEN 'purchaser' ELSE 'owner' END,NEW.changed_at);
END;
CREATE TRIGGER IF NOT EXISTS dot_service_purchaser_event_no_delete BEFORE DELETE ON dot_service_purchaser_events
BEGIN SELECT RAISE(ABORT,'Purchaser history is append-only'); END;
CREATE TRIGGER IF NOT EXISTS dot_service_purchaser_event_no_update BEFORE UPDATE ON dot_service_purchaser_events
BEGIN SELECT RAISE(ABORT,'Purchaser history is append-only'); END;

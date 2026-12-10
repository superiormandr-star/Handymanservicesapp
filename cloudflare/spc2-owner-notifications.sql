CREATE TABLE IF NOT EXISTS spc2_owner_notifications (
 id TEXT PRIMARY KEY,
 event_key TEXT NOT NULL,
 channel TEXT NOT NULL CHECK(channel IN ('email','sms')),
 category TEXT NOT NULL,
 body TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','sent','failed','uncertain')),
 provider_message_id TEXT,
 attempted_at INTEGER,
 sent_at INTEGER,
 UNIQUE(event_key,channel),
 CHECK(status <> 'sent' OR (provider_message_id IS NOT NULL AND sent_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS spc2_owner_notifications_pending ON spc2_owner_notifications(status,created_at);

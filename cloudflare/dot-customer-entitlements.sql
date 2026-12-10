-- Server-only authorization projection. Payment integrator owns all writes and reconciliation.
-- Intentionally no subdivision: the same membership covers Construction and Automotive.
CREATE TABLE IF NOT EXISTS dot_customer_entitlements (
 id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES spc2_customer_accounts(id),
 period_start INTEGER NOT NULL, period_end INTEGER NOT NULL CHECK(period_end>period_start),
 status TEXT NOT NULL CHECK(status IN ('active','revoked')),
 UNIQUE(customer_id,period_start)
);
CREATE INDEX IF NOT EXISTS dot_customer_entitlement_window ON dot_customer_entitlements(customer_id,status,period_end);

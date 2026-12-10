-- Apply only after integration review, alongside Dot's membership center schema.
CREATE TABLE IF NOT EXISTS spc2_billing_bindings (
 application_id TEXT PRIMARY KEY REFERENCES spc2_applications(id),
 membership_id TEXT NOT NULL UNIQUE,
 subject_role TEXT NOT NULL CHECK(subject_role IN ('customer','contractor','professional')),
 subject_id TEXT NOT NULL,
 package_key TEXT NOT NULL,
 created_at INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS spc2_billing_binding_immutable
BEFORE UPDATE ON spc2_billing_bindings
BEGIN
 SELECT RAISE(ABORT,'Billing ownership binding is immutable');
END;
-- Only trusted server-side registration may insert a binding after authenticating
-- the subject and validating package eligibility. Never infer ownership by email.

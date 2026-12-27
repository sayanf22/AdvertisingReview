-- Deletion requests (FEAT-004) are user data: Row-Level Security with the same policy as profiles_isolation
-- (0002_security.sql). A shop sees and creates only its own request; the owner console and the system see
-- all of them. The DML grants for dtt_app come from the default privileges set in 0002.
ALTER TABLE deletion_requests ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY deletion_requests_isolation ON deletion_requests
  USING (user_id = (SELECT NULLIF(current_setting('app.user_id', true), '')::uuid)
         OR (SELECT current_setting('app.role', true)) IN ('owner', 'system'))
  WITH CHECK (user_id = (SELECT NULLIF(current_setting('app.user_id', true), '')::uuid)
         OR (SELECT current_setting('app.role', true)) IN ('owner', 'system'));

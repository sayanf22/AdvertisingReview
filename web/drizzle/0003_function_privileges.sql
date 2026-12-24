-- Custom SQL migration: functions created by dtt_migrator are not executable by PUBLIC.
--
-- 0002_security ran ALTER DEFAULT PRIVILEGES FOR ROLE dtt_migrator IN SCHEMA public REVOKE EXECUTE ON
-- FUNCTIONS FROM PUBLIC. PostgreSQL cannot revoke the global default per schema, so that statement records
-- nothing and new functions stayed executable by everyone. The global form below does record it: from now
-- on a function that dtt_migrator creates, in any schema, needs an explicit GRANT EXECUTE TO dtt_app.
-- scripts/migrate.ts re-grants EXECUTE on the pgboss functions after every run. Functions that already
-- exist keep their privileges; the public_* functions in 0002 already revoke PUBLIC and grant dtt_app.
ALTER DEFAULT PRIVILEGES FOR ROLE dtt_migrator REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

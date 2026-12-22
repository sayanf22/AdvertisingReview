-- Custom SQL migration file, put your code below! --
-- Rules enforced by the database itself (docs/qr-claim-implementation-plan.md section 5, plan.md D16),
-- so a bug or a hand-written query cannot break them. Runs as dtt_migrator; the roles dtt_migrator and
-- dtt_app must exist (deploy/setup-server.sh in production, tests/support/pg-admin.ts in tests).

-- 1. Permanent binding (plan section 5, verbatim) -----------------------------------------------------

-- one QR per page, one page per QR
ALTER TABLE profiles ADD CONSTRAINT profiles_qr_unique UNIQUE (qr_id);
--> statement-breakpoint

-- account_id can be set once and never changed or cleared
CREATE FUNCTION qr_binding_guard() RETURNS trigger AS $$
BEGIN
  IF OLD.account_id IS NOT NULL AND NEW.account_id IS DISTINCT FROM OLD.account_id THEN
    RAISE EXCEPTION 'QR % is permanently bound', OLD.public_id;
  END IF;
  IF OLD.status = 'retired' AND NEW.status <> 'retired' THEN
    RAISE EXCEPTION 'retired QR % cannot be reused', OLD.public_id;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER qr_binding_guard BEFORE UPDATE ON qr_codes
  FOR EACH ROW EXECUTE FUNCTION qr_binding_guard();
--> statement-breakpoint

-- The printed id never changes either (plan section 3.2): /q/{public_id} must keep working for good.
CREATE FUNCTION qr_public_id_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.public_id IS DISTINCT FROM OLD.public_id THEN
    RAISE EXCEPTION 'QR % public id cannot change', OLD.public_id;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER qr_public_id_guard BEFORE UPDATE OF public_id ON qr_codes
  FOR EACH ROW EXECUTE FUNCTION qr_public_id_guard();
--> statement-breakpoint

-- 2. Insert-only audit log ---------------------------------------------------------------------------

CREATE FUNCTION audit_log_insert_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is insert-only';
END $$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER audit_log_no_update_delete BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_insert_only();
--> statement-breakpoint

CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_insert_only();
--> statement-breakpoint

-- 3. Least privilege: dtt_app (web + worker) gets DML only ------------------------------------------

DO $$
BEGIN
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO dtt_app', current_database());
END $$;
--> statement-breakpoint

REVOKE ALL ON SCHEMA public FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO dtt_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO dtt_app;
--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO dtt_app;
--> statement-breakpoint

-- QR rows are never deleted
REVOKE DELETE ON qr_codes FROM dtt_app;
--> statement-breakpoint
-- the audit log is written and read, never changed
REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM dtt_app;
--> statement-breakpoint

-- Tables and sequences created by later migrations get the same DML grants. A later migration that adds
-- a table which must not be changed (like audit_log) revokes explicitly, as above.
ALTER DEFAULT PRIVILEGES FOR ROLE dtt_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO dtt_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE dtt_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO dtt_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE dtt_migrator IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
--> statement-breakpoint

-- 4. Row-Level Security on user-owned data ------------------------------------------------------------
-- The app sets app.user_id and app.role per transaction (src/server/db/context.ts, set_config(..., true)).
-- A row is visible when it belongs to app.user_id, or when app.role is owner or system. With nothing set,
-- no rows are visible and no error is raised. dtt_migrator owns the tables and is not subject to RLS
-- (no FORCE), which is what the SECURITY DEFINER functions below rely on.

ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY profiles_isolation ON profiles
  USING (user_id = (SELECT NULLIF(current_setting('app.user_id', true), '')::uuid)
         OR (SELECT current_setting('app.role', true)) IN ('owner', 'system'))
  WITH CHECK (user_id = (SELECT NULLIF(current_setting('app.user_id', true), '')::uuid)
         OR (SELECT current_setting('app.role', true)) IN ('owner', 'system'));
--> statement-breakpoint

ALTER TABLE media ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY media_isolation ON media
  USING (user_id = (SELECT NULLIF(current_setting('app.user_id', true), '')::uuid)
         OR (SELECT current_setting('app.role', true)) IN ('owner', 'system'))
  WITH CHECK (user_id = (SELECT NULLIF(current_setting('app.user_id', true), '')::uuid)
         OR (SELECT current_setting('app.role', true)) IN ('owner', 'system'));
--> statement-breakpoint

ALTER TABLE scan_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY scan_events_isolation ON scan_events
  USING (user_id = (SELECT NULLIF(current_setting('app.user_id', true), '')::uuid)
         OR (SELECT current_setting('app.role', true)) IN ('owner', 'system'))
  WITH CHECK (user_id = (SELECT NULLIF(current_setting('app.user_id', true), '')::uuid)
         OR (SELECT current_setting('app.role', true)) IN ('owner', 'system'));
--> statement-breakpoint

ALTER TABLE link_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY link_events_isolation ON link_events
  USING (user_id = (SELECT NULLIF(current_setting('app.user_id', true), '')::uuid)
         OR (SELECT current_setting('app.role', true)) IN ('owner', 'system'))
  WITH CHECK (user_id = (SELECT NULLIF(current_setting('app.user_id', true), '')::uuid)
         OR (SELECT current_setting('app.role', true)) IN ('owner', 'system'));
--> statement-breakpoint

ALTER TABLE alert_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY alert_events_isolation ON alert_events
  USING (user_id = (SELECT NULLIF(current_setting('app.user_id', true), '')::uuid)
         OR (SELECT current_setting('app.role', true)) IN ('owner', 'system'))
  WITH CHECK (user_id = (SELECT NULLIF(current_setting('app.user_id', true), '')::uuid)
         OR (SELECT current_setting('app.role', true)) IN ('owner', 'system'));
--> statement-breakpoint

ALTER TABLE daily_stats ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY daily_stats_isolation ON daily_stats
  USING (user_id = (SELECT NULLIF(current_setting('app.user_id', true), '')::uuid)
         OR (SELECT current_setting('app.role', true)) IN ('owner', 'system'))
  WITH CHECK (user_id = (SELECT NULLIF(current_setting('app.user_id', true), '')::uuid)
         OR (SELECT current_setting('app.role', true)) IN ('owner', 'system'));
--> statement-breakpoint

-- 5. Public reads (visitors have no session) -------------------------------------------------------
-- SECURITY DEFINER: run as dtt_migrator, so they read across users, but they return only what a visitor
-- may see. search_path is pinned (pg_temp last) and every table is schema-qualified.

-- The live page for /p/{slug}. Never returns the draft. A suspended account (or a card that is no longer
-- active) returns the row with page_active = false and published = NULL.
CREATE FUNCTION public_profile_by_slug(p_slug text)
RETURNS TABLE (
  profile_id uuid,
  slug text,
  kind profile_kind,
  published jsonb,
  published_at timestamptz,
  published_version integer,
  page_active boolean
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT p.id,
         p.slug,
         p.kind,
         CASE WHEN u.status = 'approved' AND q.status = 'active' THEN p.published END,
         p.published_at,
         p.published_version,
         (u.status = 'approved' AND q.status = 'active')
  FROM public.profiles p
  JOIN public.users u ON u.id = p.user_id
  JOIN public.qr_codes q ON q.id = p.qr_id
  WHERE p.slug = p_slug
    AND p.published IS NOT NULL
$$;
--> statement-breakpoint

-- State of a scanned card for the /setup/{id} screen (plan section 4, step 1). Unknown ids return no row.
-- The business name and slug are returned only for active cards ("Coming soon" screen).
CREATE FUNCTION public_card_state(p_public_id text)
RETURNS TABLE (
  status qr_status,
  locked_until timestamptz,
  business_name text,
  slug text,
  published boolean
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT q.status,
         q.locked_until,
         CASE WHEN q.status = 'active' THEN u.business_name END,
         CASE WHEN q.status = 'active' THEN p.slug END,
         COALESCE(q.status = 'active' AND p.published IS NOT NULL, false)
  FROM public.qr_codes q
  LEFT JOIN public.users u ON u.id = q.account_id
  LEFT JOIN public.profiles p ON p.qr_id = q.id
  WHERE q.public_id = p_public_id::bpchar
$$;
--> statement-breakpoint

-- Where /q/{id} and /t/{id} go, and what to count. A row only for an active card of an approved account.
CREATE FUNCTION public_card_destination(p_public_id text)
RETURNS TABLE (
  qr_id uuid,
  user_id uuid,
  profile_id uuid,
  slug text,
  published boolean
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT q.id,
         q.account_id,
         p.id,
         p.slug,
         p.published IS NOT NULL
  FROM public.qr_codes q
  JOIN public.users u ON u.id = q.account_id
  JOIN public.profiles p ON p.qr_id = q.id
  WHERE q.public_id = p_public_id::bpchar
    AND q.status = 'active'
    AND u.status = 'approved'
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION public_profile_by_slug(text) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public_card_state(text) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public_card_destination(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public_profile_by_slug(text) TO dtt_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public_card_state(text) TO dtt_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public_card_destination(text) TO dtt_app;

CREATE TABLE "console_invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_by" uuid,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "console_invites_user_unique" UNIQUE("user_id"),
	CONSTRAINT "console_invites_token_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "console_otps" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"code_hmac" "bytea" NOT NULL,
	"intent" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"tries" integer DEFAULT 0 NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"used_at" timestamp with time zone,
	CONSTRAINT "console_otps_tries" CHECK ("console_otps"."tries" >= 0)
);
--> statement-breakpoint
CREATE TABLE "console_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"max_admins" smallint DEFAULT 2 NOT NULL,
	"max_superadmins" smallint DEFAULT 2 NOT NULL,
	CONSTRAINT "console_settings_one_row" CHECK ("console_settings"."id" = 1),
	CONSTRAINT "console_settings_max_admins" CHECK ("console_settings"."max_admins" between 0 and 1000),
	CONSTRAINT "console_settings_max_superadmins" CHECK ("console_settings"."max_superadmins" between 1 and 1000)
);
--> statement-breakpoint
ALTER TABLE "console_invites" ADD CONSTRAINT "console_invites_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "console_invites" ADD CONSTRAINT "console_invites_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "console_otps" ADD CONSTRAINT "console_otps_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "console_otps" ADD CONSTRAINT "console_otps_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
-- Console seat caps (D5 of the console-accounts plan). One row; the app role may only read it. The test
-- setups raise the caps as the database admin role, which dtt_app can't do.
INSERT INTO console_settings (id) VALUES (1);
--> statement-breakpoint
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON console_settings FROM dtt_app;
--> statement-breakpoint
-- At most max_admins admins (role staff) and max_superadmins superadmins (role owner) hold a seat, and
-- there is always at least one approved superadmin. A seat is a row with status approved, pending
-- (invited) or suspended (disabled); removed accounts (rejected) hold none. The advisory lock makes
-- parallel requests wait for each other: under READ COMMITTED every statement below takes a new
-- snapshot after the lock, so it sees the rows the other transaction committed. Shop users (role user)
-- never take the lock. SECURITY DEFINER so the counts read users and console_settings whatever the
-- caller's context; search_path pinned, tables schema-qualified.
CREATE FUNCTION console_seat_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  cap integer;
  seats integer;
  takes_seat boolean := false;
  leaves_last boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    takes_seat := NEW.role IN ('owner', 'staff') AND NEW.status IN ('approved', 'pending', 'suspended');
  ELSIF TG_OP = 'UPDATE' THEN
    takes_seat := NEW.role IN ('owner', 'staff') AND NEW.status IN ('approved', 'pending', 'suspended')
      AND (OLD.role IS DISTINCT FROM NEW.role OR OLD.status NOT IN ('approved', 'pending', 'suspended'));
  END IF;
  IF TG_OP = 'DELETE' THEN
    leaves_last := OLD.role = 'owner' AND OLD.status = 'approved';
  ELSIF TG_OP = 'UPDATE' THEN
    leaves_last := OLD.role = 'owner' AND OLD.status = 'approved' AND (NEW.role <> 'owner' OR NEW.status <> 'approved');
  END IF;

  IF takes_seat THEN
    PERFORM pg_advisory_xact_lock(hashtext('dtt_console_seats'));
    SELECT CASE WHEN NEW.role = 'owner' THEN s.max_superadmins ELSE s.max_admins END
      INTO cap FROM public.console_settings s WHERE s.id = 1;
    SELECT count(*) INTO seats FROM public.users u
      WHERE u.role = NEW.role AND u.status IN ('approved', 'pending', 'suspended') AND u.id <> NEW.id;
    IF seats >= coalesce(cap, 0) THEN
      IF NEW.role = 'owner' THEN
        RAISE EXCEPTION 'console superadmin cap reached' USING ERRCODE = 'check_violation', CONSTRAINT = 'console_superadmin_cap';
      ELSE
        RAISE EXCEPTION 'console admin cap reached' USING ERRCODE = 'check_violation', CONSTRAINT = 'console_admin_cap';
      END IF;
    END IF;
  END IF;

  IF leaves_last THEN

    PERFORM pg_advisory_xact_lock(hashtext('dtt_console_seats'));
    SELECT count(*) INTO seats FROM public.users u
      WHERE u.role = 'owner' AND u.status = 'approved' AND u.id <> OLD.id;
    IF seats = 0 THEN
      RAISE EXCEPTION 'the last superadmin must stay' USING ERRCODE = 'check_violation', CONSTRAINT = 'console_last_superadmin';
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION console_seat_guard() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER console_seat_guard BEFORE INSERT OR UPDATE OF role, status OR DELETE ON users
  FOR EACH ROW EXECUTE FUNCTION console_seat_guard();
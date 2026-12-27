CREATE TABLE "retired_slugs" (
	"slug_hash" "bytea" PRIMARY KEY NOT NULL,
	"retired_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- An erased shop's page address stays reserved for good: the app may add and read rows, never change or
-- remove them (the 0002 default privileges would grant UPDATE and DELETE; same rule as audit_log).
REVOKE UPDATE, DELETE, TRUNCATE ON "retired_slugs" FROM dtt_app;

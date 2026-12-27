CREATE TABLE "retired_slugs" (
	"slug_hash" "bytea" PRIMARY KEY NOT NULL,
	"retired_at" timestamp with time zone DEFAULT now() NOT NULL
);

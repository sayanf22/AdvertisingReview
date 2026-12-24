CREATE TABLE "email_quota" (
	"scope" text PRIMARY KEY NOT NULL,
	"paused_until" timestamp with time zone NOT NULL,
	"paused_at" timestamp with time zone DEFAULT now() NOT NULL,
	"alerted_at" timestamp with time zone,
	CONSTRAINT "email_quota_scope_check" CHECK ("email_quota"."scope" in ('daily', 'monthly'))
);
--> statement-breakpoint
CREATE TABLE "email_suppressions" (
	"email" "citext" PRIMARY KEY NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_suppressions_reason_check" CHECK ("email_suppressions"."reason" in ('bounce', 'complaint', 'manual')),
	CONSTRAINT "email_suppressions_email_check" CHECK (length("email_suppressions"."email") <= 254)
);
--> statement-breakpoint
CREATE TABLE "webhook_events" (
	"id" text PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "webhook_events_id_check" CHECK (length("webhook_events"."id") <= 255)
);
--> statement-breakpoint
CREATE INDEX "webhook_events_received_idx" ON "webhook_events" USING btree ("received_at");
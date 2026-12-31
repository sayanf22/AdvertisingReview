CREATE TABLE "page_reviews" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "page_reviews_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"profile_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"stars" smallint NOT NULL,
	"message" text,
	"visitor_hash" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "page_reviews_stars_range" CHECK ("page_reviews"."stars" between 1 and 5),
	CONSTRAINT "page_reviews_message_rule" CHECK ("page_reviews"."message" is null or ("page_reviews"."stars" <= 3 and char_length("page_reviews"."message") between 1 and 500))
);
--> statement-breakpoint
ALTER TABLE "page_reviews" ADD CONSTRAINT "page_reviews_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_reviews" ADD CONSTRAINT "page_reviews_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "page_reviews_user_stars_idx" ON "page_reviews" USING btree ("user_id","stars");--> statement-breakpoint
CREATE INDEX "page_reviews_user_low_idx" ON "page_reviews" USING btree ("user_id","id") WHERE "page_reviews"."stars" <= 3;--> statement-breakpoint
CREATE INDEX "page_reviews_profile_visitor_created_idx" ON "page_reviews" USING btree ("profile_id","visitor_hash","created_at");--> statement-breakpoint
CREATE INDEX "page_reviews_created_idx" ON "page_reviews" USING btree ("created_at");
--> statement-breakpoint
-- Star ratings (page_reviews) are user data: Row-Level Security with the same policy as profiles_isolation
-- (0002_security.sql) and deletion_requests_isolation (0009). A shop sees only the ratings of its own page;
-- the owner console and the system (the public rating endpoint inserts as system) see all of them. The DML
-- grants for dtt_app come from the default privileges set in 0002.
ALTER TABLE page_reviews ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY page_reviews_isolation ON page_reviews
  USING (user_id = (SELECT NULLIF(current_setting('app.user_id', true), '')::uuid)
         OR (SELECT current_setting('app.role', true)) IN ('owner', 'system'))
  WITH CHECK (user_id = (SELECT NULLIF(current_setting('app.user_id', true), '')::uuid)
         OR (SELECT current_setting('app.role', true)) IN ('owner', 'system'));
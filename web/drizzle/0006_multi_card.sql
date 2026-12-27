ALTER TABLE "batches" ADD COLUMN "issued_for" uuid;--> statement-breakpoint
ALTER TABLE "qr_codes" ADD COLUMN "switched_off_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "batches" ADD CONSTRAINT "batches_issued_for_users_id_fk" FOREIGN KEY ("issued_for") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qr_codes" ADD CONSTRAINT "qr_codes_switched_off_status" CHECK ("qr_codes"."switched_off_at" is null or "qr_codes"."status" = 'suspended');
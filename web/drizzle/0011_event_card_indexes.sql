CREATE INDEX "alert_events_created_idx" ON "alert_events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "link_events_created_idx" ON "link_events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "qr_codes_batch_public_idx" ON "qr_codes" USING btree ("batch_id","public_id");--> statement-breakpoint
CREATE INDEX "qr_codes_claim_id_idx" ON "qr_codes" USING btree ("claim_id") WHERE "qr_codes"."claim_id" is not null;--> statement-breakpoint
CREATE INDEX "qr_codes_sold_by_idx" ON "qr_codes" USING btree ("sold_by") WHERE "qr_codes"."sold_by" is not null;--> statement-breakpoint
CREATE INDEX "scan_events_created_idx" ON "scan_events" USING btree ("created_at");
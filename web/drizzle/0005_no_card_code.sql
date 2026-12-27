-- FEAT-0: cards have no card code and there is no sale step. Owner approval of the sign-up is the gate.
-- The unused columns and tables (card_code_hmac, claim_tickets, print_files, ...) stay so the previous
-- release still runs after a rollback; a later release drops them.
ALTER TABLE "claims" ALTER COLUMN "business" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "qr_codes" ALTER COLUMN "card_code_hmac" DROP NOT NULL;--> statement-breakpoint
-- A sold card is now just a card in stock: anyone holding it can send a sign-up request. The `sold`
-- enum value stays (Postgres can't drop enum values) and the code treats it like `in_stock`.
UPDATE "qr_codes" SET "status" = 'in_stock', "updated_at" = now() WHERE "status" = 'sold';

ALTER TABLE "repetitions" ADD COLUMN "account_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "repetitions" ADD COLUMN "destination_account_id" uuid;--> statement-breakpoint
ALTER TABLE "repetitions" ADD COLUMN "time_zone" text DEFAULT 'UTC' NOT NULL;--> statement-breakpoint
ALTER TABLE "repetitions" ADD COLUMN "local_time" text DEFAULT '00:00:00' NOT NULL;--> statement-breakpoint
ALTER TABLE "repetitions" ADD COLUMN "materialized_through" date;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "detached" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "skipped" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "repetitions" ADD CONSTRAINT "repetitions_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repetitions" ADD CONSTRAINT "repetitions_destination_account_id_accounts_id_fk" FOREIGN KEY ("destination_account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "repetitions_owner_idx" ON "repetitions" USING btree ("owner_type","owner_id");--> statement-breakpoint
CREATE INDEX "repetitions_account_idx" ON "repetitions" USING btree ("account_id");--> statement-breakpoint
ALTER TABLE "repetitions" ADD CONSTRAINT "repetitions_owner_type" CHECK ("repetitions"."owner_type" in ('user','group'));--> statement-breakpoint
ALTER TABLE "repetitions" ADD CONSTRAINT "repetitions_frequency" CHECK ("repetitions"."frequency" in ('daily','weekly','monthly','yearly'));--> statement-breakpoint
ALTER TABLE "repetitions" ADD CONSTRAINT "repetitions_interval" CHECK ("repetitions"."interval" >= 1);--> statement-breakpoint
ALTER TABLE "repetitions" ADD CONSTRAINT "repetitions_end_date" CHECK ("repetitions"."end_date" is null or "repetitions"."end_date" >= "repetitions"."start_date");
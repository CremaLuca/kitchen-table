ALTER TABLE "default_settings" ADD COLUMN "notify_shared_transaction" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "default_settings" ADD COLUMN "notify_group_invite" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "default_settings" ADD COLUMN "notify_budget_exceeded" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "default_settings" ADD COLUMN "notify_recurring_reminder" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "default_settings" ADD COLUMN "notify_import_summary" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "notify_shared_transaction" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "notify_group_invite" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "notify_budget_exceeded" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "notify_recurring_reminder" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "notify_import_summary" boolean DEFAULT true NOT NULL;
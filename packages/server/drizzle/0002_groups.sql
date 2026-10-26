ALTER TABLE "invites" ADD COLUMN "role" text;--> statement-breakpoint
ALTER TABLE "invites" ADD CONSTRAINT "invites_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invites" ADD CONSTRAINT "invites_role" CHECK ("invites"."role" is null or "invites"."role" in ('editor','viewer'));--> statement-breakpoint
ALTER TABLE "invites" ADD CONSTRAINT "invites_group_role" CHECK (("invites"."group_id" is null) = ("invites"."role" is null));
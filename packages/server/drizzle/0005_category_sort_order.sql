ALTER TABLE "categories" ADD COLUMN "sort_order" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
UPDATE "categories" c
SET "sort_order" = r.rn
FROM (
  SELECT "id", (row_number() OVER (
    PARTITION BY "owner_type", "owner_id", "kind", "parent_id"
    ORDER BY "name", "id"
  ) - 1)::integer AS rn
  FROM "categories"
  WHERE "system_key" IS NULL
) r
WHERE c."id" = r."id";
ALTER TABLE "vault_attachments" ADD COLUMN "storage_key" text;--> statement-breakpoint
ALTER TABLE "vault_attachments" ALTER COLUMN "ciphertext" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "vault_attachments" ALTER COLUMN "key_version" DROP NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "vault_attachments_storage_key_uq" ON "vault_attachments" USING btree ("storage_key");--> statement-breakpoint
CREATE TABLE "vault_environments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "project_id" uuid REFERENCES "projects"("id") ON DELETE CASCADE,
  "environment" text NOT NULL,
  "ciphertext" text NOT NULL,
  "key_version" integer NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX "vault_environments_project_scope_uq" ON "vault_environments" USING btree ("user_id", "project_id", "environment") WHERE "project_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "vault_environments_global_scope_uq" ON "vault_environments" USING btree ("user_id", "environment") WHERE "project_id" IS NULL;--> statement-breakpoint
CREATE INDEX "vault_environments_project_idx" ON "vault_environments" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "entity_reactions_target_idx" ON "entity_reactions" USING btree ("target_type", "target_id");

--> statement-breakpoint
INSERT INTO "analytics_daily_aggregates" ("day", "metric", "dimension", "bucket", "count")
SELECT r."day", 'reaction', (r."target_type" || ':' || r."reaction_type"), 0, count(*)::int
FROM "entity_reactions" r
JOIN "analytics_daily_aggregates" rolled ON rolled."day" = r."day" AND rolled."metric" = 'rolled'
GROUP BY r."day", r."target_type", r."reaction_type"
ON CONFLICT ("day", "metric", "dimension", "bucket") DO UPDATE SET "count" = EXCLUDED."count";

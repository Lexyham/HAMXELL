ALTER TABLE "projects" ADD COLUMN "embed_url" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "embed_domains" jsonb DEFAULT '[]'::jsonb NOT NULL;
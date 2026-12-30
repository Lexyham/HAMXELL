ALTER TABLE "journal_posts" ADD COLUMN "publication_status" text DEFAULT 'DRAFT' NOT NULL;--> statement-breakpoint
UPDATE "journal_posts" SET "publication_status" = 'PUBLISHED' WHERE "is_published" = true;

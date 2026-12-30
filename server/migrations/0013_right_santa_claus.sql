CREATE TABLE "content_drafts" (
	"entity_type" text NOT NULL,
	"entity_key" text NOT NULL,
	"data" jsonb NOT NULL,
	"base_revision" integer,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "content_drafts_entity_type_entity_key_pk" PRIMARY KEY("entity_type","entity_key")
);

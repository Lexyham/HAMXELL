CREATE TABLE "analytics_daily_aggregates" (
	"day" text NOT NULL,
	"metric" text NOT NULL,
	"dimension" text NOT NULL,
	"bucket" double precision DEFAULT 0 NOT NULL,
	"count" integer NOT NULL,
	CONSTRAINT "analytics_daily_aggregates_day_metric_dimension_bucket_pk" PRIMARY KEY("day","metric","dimension","bucket")
);
--> statement-breakpoint
CREATE TABLE "analytics_project_aggregates" (
	"day" text NOT NULL,
	"project_id" uuid NOT NULL,
	"views" integer DEFAULT 0 NOT NULL,
	"stars" integer DEFAULT 0 NOT NULL,
	"opens" integer DEFAULT 0 NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "analytics_project_aggregates_day_project_id_pk" PRIMARY KEY("day","project_id")
);
--> statement-breakpoint
ALTER TABLE "analytics_events" ADD COLUMN "country" text;
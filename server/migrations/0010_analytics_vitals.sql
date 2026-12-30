ALTER TABLE "analytics_events" ADD COLUMN "metric" text;--> statement-breakpoint
ALTER TABLE "analytics_events" ADD COLUMN "metric_value" double precision;--> statement-breakpoint
ALTER TABLE "analytics_events" ADD COLUMN "path" text;
ALTER TABLE "projects" ADD COLUMN "voice_speed" double precision;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "voice_resped_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "voice_takes" ADD COLUMN "speed" double precision DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "voice_takes" ADD COLUMN "source_r2_key" text;--> statement-breakpoint
ALTER TABLE "voice_takes" ADD COLUMN "source_duration_ms" integer;--> statement-breakpoint
ALTER TABLE "voice_takes" ADD COLUMN "source_timings" jsonb;
--> statement-breakpoint
UPDATE "voice_takes" SET "source_r2_key" = "r2_key", "source_duration_ms" = "duration_ms",
  "source_timings" = "timings" WHERE "source_r2_key" IS NULL AND "r2_key" IS NOT NULL;
--> statement-breakpoint
UPDATE "projects" SET "voice_speed" = 1 WHERE "id" IN
  (SELECT DISTINCT "project_id" FROM "voice_takes" WHERE "r2_key" IS NOT NULL);

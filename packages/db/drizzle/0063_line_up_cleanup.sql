ALTER TABLE "thumbnails" DROP COLUMN "title";--> statement-breakpoint
ALTER TABLE "thumbnails" DROP COLUMN "approved_at";--> statement-breakpoint
ALTER TABLE "thumbnails" DROP COLUMN "result";--> statement-breakpoint
ALTER TABLE "thumbnails" DROP COLUMN "watch_time_share";--> statement-breakpoint
UPDATE "publish_records" SET "metadata" = "metadata" - 'titleOptions' - 'titleScores' - 'titleSlotMisses';

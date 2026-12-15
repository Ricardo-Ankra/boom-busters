CREATE TYPE "public"."link_comment_status" AS ENUM('pending', 'posted', 'failed');--> statement-breakpoint
ALTER TABLE "publish_records" ADD COLUMN "link_comment_status" "link_comment_status";--> statement-breakpoint
ALTER TABLE "publish_records" ADD COLUMN "link_comment_id" text;--> statement-breakpoint
ALTER TABLE "publish_records" ADD COLUMN "link_comment_error" text;--> statement-breakpoint
ALTER TABLE "publish_records" ADD COLUMN "link_comment_posted_at" timestamp with time zone;
ALTER TABLE "thumbnail_packages" RENAME TO "thumbnails";
--> statement-breakpoint
ALTER TABLE "thumbnails" RENAME CONSTRAINT "thumbnail_packages_pkey" TO "thumbnails_pkey";
--> statement-breakpoint
ALTER TABLE "thumbnails" RENAME CONSTRAINT "thumbnail_packages_publish_record_id_publish_records_id_fk" TO "thumbnails_publish_record_id_publish_records_id_fk";
--> statement-breakpoint
ALTER INDEX "thumbnail_packages_record_idx" RENAME TO "thumbnails_record_idx";

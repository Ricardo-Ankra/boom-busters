CREATE TABLE "publish_variants" (
	"id" text PRIMARY KEY NOT NULL,
	"publish_record_id" text NOT NULL,
	"position" integer NOT NULL,
	"thumbnail_id" text NOT NULL,
	"title_id" text NOT NULL,
	"result" text,
	"watch_time_share" real,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "title_candidates" (
	"id" text PRIMARY KEY NOT NULL,
	"publish_record_id" text NOT NULL,
	"text" text NOT NULL,
	"origin" text NOT NULL,
	"score" integer,
	"scored_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "thumbnails" ADD COLUMN "paired_title_id" text;--> statement-breakpoint
ALTER TABLE "publish_variants" ADD CONSTRAINT "publish_variants_publish_record_id_publish_records_id_fk" FOREIGN KEY ("publish_record_id") REFERENCES "public"."publish_records"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publish_variants" ADD CONSTRAINT "publish_variants_thumbnail_id_thumbnails_id_fk" FOREIGN KEY ("thumbnail_id") REFERENCES "public"."thumbnails"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publish_variants" ADD CONSTRAINT "publish_variants_title_id_title_candidates_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."title_candidates"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_candidates" ADD CONSTRAINT "title_candidates_publish_record_id_publish_records_id_fk" FOREIGN KEY ("publish_record_id") REFERENCES "public"."publish_records"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "publish_variants_record_position_key" ON "publish_variants" USING btree ("publish_record_id","position");--> statement-breakpoint
CREATE INDEX "publish_variants_thumbnail_idx" ON "publish_variants" USING btree ("thumbnail_id");--> statement-breakpoint
CREATE INDEX "publish_variants_title_idx" ON "publish_variants" USING btree ("title_id");--> statement-breakpoint
CREATE UNIQUE INDEX "title_candidates_record_text_key" ON "title_candidates" USING btree ("publish_record_id",lower("text"));--> statement-breakpoint
ALTER TABLE "thumbnails" ADD CONSTRAINT "thumbnails_paired_title_id_title_candidates_id_fk" FOREIGN KEY ("paired_title_id") REFERENCES "public"."title_candidates"("id") ON DELETE set null ON UPDATE no action;
CREATE TYPE "public"."still_batch_state" AS ENUM('sending', 'sent', 'done', 'collected', 'expired', 'failed', 'cancelled', 'finish-now', 'abandoned');--> statement-breakpoint
CREATE TABLE "still_batches" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"run_id" text NOT NULL,
	"batch_name" text,
	"model" text NOT NULL,
	"items" jsonb NOT NULL,
	"state" "still_batch_state" DEFAULT 'sending' NOT NULL,
	"ledger_id" text,
	"reserved_usd" numeric(12, 4) DEFAULT '0' NOT NULL,
	"sent_at" timestamp with time zone,
	"settled_at" timestamp with time zone,
	"collected_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "still_batches" ADD CONSTRAINT "still_batches_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "still_batches_project_state_idx" ON "still_batches" USING btree ("project_id","state");--> statement-breakpoint
CREATE INDEX "still_batches_state_idx" ON "still_batches" USING btree ("state");
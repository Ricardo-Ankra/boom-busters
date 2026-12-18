ALTER TABLE "project_sets" ADD COLUMN "occupants" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_sets" ADD COLUMN "occupied_plate" jsonb;
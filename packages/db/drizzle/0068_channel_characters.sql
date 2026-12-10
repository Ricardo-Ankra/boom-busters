CREATE TABLE "channel_characters" (
	"id" text PRIMARY KEY NOT NULL,
	"channel_id" text NOT NULL,
	"name" text NOT NULL,
	"role" text NOT NULL,
	"identity_string" text DEFAULT '' NOT NULL,
	"guardrail" text DEFAULT '' NOT NULL,
	"photos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"dismissed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cast_members" ADD COLUMN "channel_character_id" text;--> statement-breakpoint
ALTER TABLE "channel_characters" ADD CONSTRAINT "channel_characters_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cast_members" ADD CONSTRAINT "cast_members_channel_character_id_channel_characters_id_fk" FOREIGN KEY ("channel_character_id") REFERENCES "public"."channel_characters"("id") ON DELETE set null ON UPDATE no action;
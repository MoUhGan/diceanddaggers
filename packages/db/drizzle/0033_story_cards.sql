CREATE TABLE "story_card_seen" (
	"card_id" uuid NOT NULL,
	"profile_id" uuid NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "story_card_seen_card_id_profile_id_pk" PRIMARY KEY("card_id","profile_id")
);
--> statement-breakpoint
CREATE TABLE "story_cards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"text" text DEFAULT '' NOT NULL,
	"created_by_profile_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "story_cards_kind" CHECK ("story_cards"."kind" IN ('chapter', 'narration')),
	CONSTRAINT "story_cards_title_length" CHECK (length("story_cards"."title") <= 160),
	CONSTRAINT "story_cards_text_length" CHECK (length("story_cards"."text") <= 4000)
);
--> statement-breakpoint
ALTER TABLE "story_card_seen" ADD CONSTRAINT "story_card_seen_card_id_story_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."story_cards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_card_seen" ADD CONSTRAINT "story_card_seen_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_cards" ADD CONSTRAINT "story_cards_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_cards" ADD CONSTRAINT "story_cards_created_by_profile_id_profiles_id_fk" FOREIGN KEY ("created_by_profile_id") REFERENCES "public"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "story_cards_campaign_idx" ON "story_cards" USING btree ("campaign_id","created_at");
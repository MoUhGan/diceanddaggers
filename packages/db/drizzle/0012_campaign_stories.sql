CREATE TABLE "campaign_stories" (
	"campaign_id" uuid PRIMARY KEY NOT NULL,
	"story" jsonb NOT NULL,
	"version" bigint DEFAULT 1 NOT NULL,
	"updated_by_profile_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campaign_stories_story_is_object" CHECK (jsonb_typeof("campaign_stories"."story") = 'object'),
	CONSTRAINT "campaign_stories_version" CHECK ("campaign_stories"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "campaign_stories" ADD CONSTRAINT "campaign_stories_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_stories" ADD CONSTRAINT "campaign_stories_updated_by_profile_id_profiles_id_fk" FOREIGN KEY ("updated_by_profile_id") REFERENCES "public"."profiles"("id") ON DELETE set null ON UPDATE no action;
CREATE TABLE "character_deaths" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"actor_id" uuid,
	"name" text NOT NULL,
	"cause" text NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"funny_line" text DEFAULT '' NOT NULL,
	"last_words" text DEFAULT '' NOT NULL,
	"died_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revived_at" timestamp with time zone,
	"revived_how" text,
	CONSTRAINT "character_deaths_cause" CHECK ("character_deaths"."cause" IN ('saves', 'massive', 'damage')),
	CONSTRAINT "character_deaths_last_words_length" CHECK (length("character_deaths"."last_words") <= 300)
);
--> statement-breakpoint
ALTER TABLE "combatants" ADD COLUMN "last_hit" jsonb;--> statement-breakpoint
ALTER TABLE "combatants" ADD COLUMN "knockdowns" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "character_deaths" ADD CONSTRAINT "character_deaths_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "character_deaths" ADD CONSTRAINT "character_deaths_actor_id_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."actors"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "character_deaths_campaign_idx" ON "character_deaths" USING btree ("campaign_id","died_at");
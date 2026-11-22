CREATE TABLE "character_wishes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"srd_item_id" text,
	"wish" text NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "character_wishes_wish_length" CHECK (length("character_wishes"."wish") BETWEEN 1 AND 200),
	CONSTRAINT "character_wishes_reason_length" CHECK (length("character_wishes"."reason") <= 500),
	CONSTRAINT "character_wishes_status" CHECK ("character_wishes"."status" IN ('new', 'planned', 'declined')),
	CONSTRAINT "character_wishes_srd_id" CHECK ("character_wishes"."srd_item_id" IS NULL OR "character_wishes"."srd_item_id" ~ '^[a-z0-9-]{1,80}$')
);
--> statement-breakpoint
ALTER TABLE "character_wishes" ADD CONSTRAINT "character_wishes_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "character_wishes" ADD CONSTRAINT "character_wishes_actor_id_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."actors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "character_wishes_actor_idx" ON "character_wishes" USING btree ("actor_id","sort_order");--> statement-breakpoint
CREATE INDEX "character_wishes_campaign_idx" ON "character_wishes" USING btree ("campaign_id");
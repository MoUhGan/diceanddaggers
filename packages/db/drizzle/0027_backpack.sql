CREATE TABLE "actor_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text DEFAULT 'gear' NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"weight_lb" numeric(8, 2),
	"value_cp" bigint,
	"equipped" boolean DEFAULT false NOT NULL,
	"attuned" boolean DEFAULT false NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "actor_items_name_length" CHECK (length("actor_items"."name") BETWEEN 1 AND 120),
	CONSTRAINT "actor_items_kind" CHECK ("actor_items"."kind" IN ('weapon','armor','shield','magic','potion','gear','tool','ammo','treasure','other')),
	CONSTRAINT "actor_items_quantity" CHECK ("actor_items"."quantity" BETWEEN 0 AND 9999),
	CONSTRAINT "actor_items_weight" CHECK ("actor_items"."weight_lb" IS NULL OR "actor_items"."weight_lb" >= 0),
	CONSTRAINT "actor_items_value" CHECK ("actor_items"."value_cp" IS NULL OR "actor_items"."value_cp" >= 0),
	CONSTRAINT "actor_items_notes_length" CHECK (length("actor_items"."notes") <= 2000)
);
--> statement-breakpoint
CREATE TABLE "actor_purses" (
	"actor_id" uuid PRIMARY KEY NOT NULL,
	"campaign_id" uuid NOT NULL,
	"cp" bigint DEFAULT 0 NOT NULL,
	"sp" bigint DEFAULT 0 NOT NULL,
	"ep" bigint DEFAULT 0 NOT NULL,
	"gp" bigint DEFAULT 0 NOT NULL,
	"pp" bigint DEFAULT 0 NOT NULL,
	"seeded_at" timestamp with time zone,
	"version" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "actor_purses_not_negative" CHECK ("actor_purses"."cp" >= 0 AND "actor_purses"."sp" >= 0 AND "actor_purses"."ep" >= 0 AND "actor_purses"."gp" >= 0 AND "actor_purses"."pp" >= 0)
);
--> statement-breakpoint
ALTER TABLE "actor_items" ADD CONSTRAINT "actor_items_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actor_items" ADD CONSTRAINT "actor_items_actor_id_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."actors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actor_purses" ADD CONSTRAINT "actor_purses_actor_id_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."actors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actor_purses" ADD CONSTRAINT "actor_purses_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "actor_items_actor_idx" ON "actor_items" USING btree ("actor_id","sort_order");
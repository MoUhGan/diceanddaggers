CREATE TABLE "combat_encounters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"round" integer DEFAULT 1 NOT NULL,
	"active_combatant_id" uuid,
	"version" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "combat_encounters_one_per_campaign" UNIQUE("campaign_id"),
	CONSTRAINT "combat_encounters_round" CHECK ("combat_encounters"."round" >= 1)
);
--> statement-breakpoint
CREATE TABLE "combatants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"encounter_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"token_id" uuid,
	"actor_id" uuid,
	"name" text NOT NULL,
	"initiative" integer,
	"hp_current" integer,
	"hp_max" integer,
	"conditions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"is_hidden" boolean DEFAULT false NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "combatants_name_len" CHECK (char_length("combatants"."name") BETWEEN 1 AND 120),
	CONSTRAINT "combatants_conditions_array" CHECK (jsonb_typeof("combatants"."conditions") = 'array'),
	CONSTRAINT "combatants_hp" CHECK (("combatants"."hp_max" IS NULL OR "combatants"."hp_max" >= 1) AND ("combatants"."hp_current" IS NULL OR "combatants"."hp_current" >= 0))
);
--> statement-breakpoint
ALTER TABLE "combat_encounters" ADD CONSTRAINT "combat_encounters_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "combatants" ADD CONSTRAINT "combatants_encounter_id_combat_encounters_id_fk" FOREIGN KEY ("encounter_id") REFERENCES "public"."combat_encounters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "combatants" ADD CONSTRAINT "combatants_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "combatants" ADD CONSTRAINT "combatants_token_id_tokens_id_fk" FOREIGN KEY ("token_id") REFERENCES "public"."tokens"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "combatants" ADD CONSTRAINT "combatants_actor_id_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."actors"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "combatants_encounter_idx" ON "combatants" USING btree ("encounter_id");
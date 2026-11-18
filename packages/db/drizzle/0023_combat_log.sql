CREATE TABLE "combat_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"encounter_id" uuid NOT NULL,
	"round" integer NOT NULL,
	"text" text NOT NULL,
	"dm_text" text,
	"dm_only" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "combat_log" ADD CONSTRAINT "combat_log_encounter_id_combat_encounters_id_fk" FOREIGN KEY ("encounter_id") REFERENCES "public"."combat_encounters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "combat_log_encounter_idx" ON "combat_log" USING btree ("encounter_id","created_at");
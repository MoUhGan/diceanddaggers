ALTER TABLE "combatants" ADD COLUMN "action_used" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "combatants" ADD COLUMN "attacks_left" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "combatants" ADD COLUMN "bonus_used" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "combatants" ADD COLUMN "reaction_used" boolean DEFAULT false NOT NULL;
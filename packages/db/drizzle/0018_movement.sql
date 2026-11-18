ALTER TABLE "combatants" ADD COLUMN "movement_used" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "combatants" ADD COLUMN "dashed" boolean DEFAULT false NOT NULL;
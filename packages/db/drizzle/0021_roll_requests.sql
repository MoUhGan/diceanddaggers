ALTER TABLE "combatants" ADD COLUMN "free_rolls" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "combatants" ADD COLUMN "roll_request" jsonb;
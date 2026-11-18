ALTER TABLE "combat_encounters" ADD COLUMN "balance" text;--> statement-breakpoint
ALTER TABLE "combat_encounters" ADD COLUMN "balance_note" text;--> statement-breakpoint
ALTER TABLE "combatants" ADD COLUMN "stat_block" text;--> statement-breakpoint
ALTER TABLE "combatants" ADD COLUMN "hp_base" integer;
CREATE TABLE "dice_rolls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"rolled_by_profile_id" uuid NOT NULL,
	"expression" text NOT NULL,
	"dice_terms" jsonb NOT NULL,
	"modifier_total" integer NOT NULL,
	"total" integer NOT NULL,
	"roll_mode" text NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dice_rolls_mode" CHECK ("dice_rolls"."roll_mode" IN ('public', 'dm_only', 'self_only')),
	CONSTRAINT "dice_rolls_expression_len" CHECK (char_length("dice_rolls"."expression") BETWEEN 1 AND 100),
	CONSTRAINT "dice_rolls_reason_len" CHECK (char_length("dice_rolls"."reason") <= 200),
	CONSTRAINT "dice_rolls_terms_is_array" CHECK (jsonb_typeof("dice_rolls"."dice_terms") = 'array')
);
--> statement-breakpoint
ALTER TABLE "dice_rolls" ADD CONSTRAINT "dice_rolls_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dice_rolls" ADD CONSTRAINT "dice_rolls_rolled_by_profile_id_profiles_id_fk" FOREIGN KEY ("rolled_by_profile_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "dice_rolls_recent_idx" ON "dice_rolls" USING btree ("campaign_id","created_at" DESC NULLS LAST);
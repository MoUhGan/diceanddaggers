CREATE TABLE "audit_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_profile_id" uuid,
	"campaign_id" uuid,
	"action" text NOT NULL,
	"target_type" text,
	"target_id" text,
	"outcome" text NOT NULL,
	"request_id" uuid,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "audit_log_outcome" CHECK ("audit_log"."outcome" IN ('success', 'denied', 'error')),
	CONSTRAINT "audit_log_action_format" CHECK ("audit_log"."action" ~ '^[a-z_]+(\.[a-z_]+)+$')
);
--> statement-breakpoint
CREATE TABLE "campaign_invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"created_by_profile_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"invited_role" text DEFAULT 'player' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"max_uses" integer DEFAULT 1 NOT NULL,
	"uses_count" integer DEFAULT 0 NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campaign_invites_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "campaign_invites_role" CHECK ("campaign_invites"."invited_role" IN ('co_dm', 'player', 'spectator')),
	CONSTRAINT "campaign_invites_max_uses" CHECK ("campaign_invites"."max_uses" BETWEEN 1 AND 50),
	CONSTRAINT "campaign_invites_uses" CHECK ("campaign_invites"."uses_count" >= 0 AND "campaign_invites"."uses_count" <= "campaign_invites"."max_uses"),
	CONSTRAINT "campaign_invites_hash_format" CHECK ("campaign_invites"."token_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "campaign_members" (
	"campaign_id" uuid NOT NULL,
	"profile_id" uuid NOT NULL,
	"role" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"permissions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"version" bigint DEFAULT 0 NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone,
	CONSTRAINT "campaign_members_campaign_id_profile_id_pk" PRIMARY KEY("campaign_id","profile_id"),
	CONSTRAINT "campaign_members_role" CHECK ("campaign_members"."role" IN ('dm', 'co_dm', 'player', 'spectator'))
);
--> statement-breakpoint
CREATE TABLE "campaign_state" (
	"campaign_id" uuid PRIMARY KEY NOT NULL,
	"active_scene_id" uuid,
	"active_game_session_id" uuid,
	"active_encounter_id" uuid,
	"state_version" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campaign_state_version_nonnegative" CHECK ("campaign_state"."state_version" >= 0)
);
--> statement-breakpoint
CREATE TABLE "campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_profile_id" uuid NOT NULL,
	"ruleset_id" uuid,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"version" bigint DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campaigns_name_length" CHECK (length("campaigns"."name") BETWEEN 1 AND 120),
	CONSTRAINT "campaigns_description_length" CHECK (length("campaigns"."description") <= 5000),
	CONSTRAINT "campaigns_status" CHECK ("campaigns"."status" IN ('draft', 'active', 'archived')),
	CONSTRAINT "campaigns_version_nonnegative" CHECK ("campaigns"."version" >= 0)
);
--> statement-breakpoint
CREATE TABLE "http_idempotency_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"profile_id" uuid NOT NULL,
	"route_key" text NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"request_hash" text NOT NULL,
	"status" text NOT NULL,
	"response_status" integer,
	"response_json" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone DEFAULT now() + interval '24 hours' NOT NULL,
	CONSTRAINT "http_idempotency_keys_scope_unique" UNIQUE("profile_id","route_key","idempotency_key"),
	CONSTRAINT "http_idempotency_keys_status" CHECK ("http_idempotency_keys"."status" IN ('in_progress', 'completed', 'failed')),
	CONSTRAINT "http_idempotency_keys_hash_format" CHECK ("http_idempotency_keys"."request_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_profile_id_profiles_id_fk" FOREIGN KEY ("actor_profile_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_invites" ADD CONSTRAINT "campaign_invites_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_invites" ADD CONSTRAINT "campaign_invites_created_by_profile_id_profiles_id_fk" FOREIGN KEY ("created_by_profile_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_members" ADD CONSTRAINT "campaign_members_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_members" ADD CONSTRAINT "campaign_members_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_state" ADD CONSTRAINT "campaign_state_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_owner_profile_id_profiles_id_fk" FOREIGN KEY ("owner_profile_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_ruleset_id_rulesets_id_fk" FOREIGN KEY ("ruleset_id") REFERENCES "public"."rulesets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "http_idempotency_keys" ADD CONSTRAINT "http_idempotency_keys_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_log_campaign_idx" ON "audit_log" USING btree ("campaign_id","occurred_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "audit_log_actor_idx" ON "audit_log" USING btree ("actor_profile_id","occurred_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "campaign_invites_campaign_idx" ON "campaign_invites" USING btree ("campaign_id","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "campaign_members_one_dm_idx" ON "campaign_members" USING btree ("campaign_id") WHERE "campaign_members"."role" = 'dm';--> statement-breakpoint
CREATE INDEX "campaign_members_profile_idx" ON "campaign_members" USING btree ("profile_id","is_active");--> statement-breakpoint
CREATE INDEX "campaign_members_role_idx" ON "campaign_members" USING btree ("campaign_id","role");--> statement-breakpoint
CREATE INDEX "campaigns_owner_idx" ON "campaigns" USING btree ("owner_profile_id");--> statement-breakpoint
CREATE INDEX "http_idempotency_keys_expiry_idx" ON "http_idempotency_keys" USING btree ("expires_at");
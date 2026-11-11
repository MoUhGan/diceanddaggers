CREATE TABLE "actors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"owner_profile_id" uuid,
	"ruleset_id" uuid,
	"kind" text NOT NULL,
	"parent_actor_id" uuid,
	"name" text NOT NULL,
	"portrait_asset_id" uuid,
	"visibility" text DEFAULT 'party' NOT NULL,
	"level" integer,
	"experience_points" bigint DEFAULT 0 NOT NULL,
	"hp_current" integer DEFAULT 1 NOT NULL,
	"hp_max" integer DEFAULT 1 NOT NULL,
	"temp_hp" integer DEFAULT 0 NOT NULL,
	"armor_class" integer,
	"speed" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"ability_scores" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"skills" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sheet_data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"resource_state" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"creation_status" text,
	"creation_profile" text,
	"submitted_revision" bigint,
	"version" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "actors_id_campaign_unique" UNIQUE("id","campaign_id"),
	CONSTRAINT "actors_kind" CHECK ("actors"."kind" IN ('pc', 'npc', 'monster', 'companion')),
	CONSTRAINT "actors_visibility" CHECK ("actors"."visibility" IN ('dm', 'party', 'owner', 'custom')),
	CONSTRAINT "actors_name_length" CHECK (length("actors"."name") BETWEEN 1 AND 120),
	CONSTRAINT "actors_level" CHECK ("actors"."level" IS NULL OR "actors"."level" BETWEEN 1 AND 30),
	CONSTRAINT "actors_xp" CHECK ("actors"."experience_points" >= 0),
	CONSTRAINT "actors_hp" CHECK ("actors"."hp_max" >= 1 AND "actors"."temp_hp" >= 0),
	CONSTRAINT "actors_version_nonnegative" CHECK ("actors"."version" >= 0),
	CONSTRAINT "actors_not_own_parent" CHECK ("actors"."parent_actor_id" IS NULL OR "actors"."parent_actor_id" <> "actors"."id"),
	CONSTRAINT "actors_pc_owner" CHECK ("actors"."kind" <> 'pc' OR "actors"."owner_profile_id" IS NOT NULL),
	CONSTRAINT "actors_creation_status" CHECK (("actors"."kind" = 'pc') = ("actors"."creation_status" IS NOT NULL) AND ("actors"."creation_status" IS NULL OR "actors"."creation_status" IN ('draft', 'ready', 'pending_review', 'approved', 'changes_requested', 'rejected', 'retired'))),
	CONSTRAINT "actors_creation_profile" CHECK ("actors"."creation_profile" IS NULL OR "actors"."creation_profile" ~ '^[a-z][a-z0-9-]{0,40}$'),
	CONSTRAINT "actors_submitted_revision" CHECK ("actors"."submitted_revision" IS NULL OR "actors"."submitted_revision" >= 0),
	CONSTRAINT "actors_sheet_is_object" CHECK (jsonb_typeof("actors"."sheet_data") = 'object')
);
--> statement-breakpoint
CREATE TABLE "character_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"actor_revision" bigint NOT NULL,
	"decision" text NOT NULL,
	"reviewer_profile_id" uuid NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "character_reviews_decision" CHECK ("character_reviews"."decision" IN ('approve', 'request_changes', 'reject')),
	CONSTRAINT "character_reviews_revision" CHECK ("character_reviews"."actor_revision" >= 0),
	CONSTRAINT "character_reviews_note_length" CHECK (length("character_reviews"."note") <= 2000)
);
--> statement-breakpoint
CREATE TABLE "character_waivers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"profile_id" uuid NOT NULL,
	"actor_id" uuid,
	"reason" text NOT NULL,
	"issued_by_profile_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by_profile_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "character_waivers_reason_length" CHECK (length("character_waivers"."reason") BETWEEN 1 AND 500),
	CONSTRAINT "character_waivers_expiry" CHECK ("character_waivers"."expires_at" > "character_waivers"."created_at"),
	CONSTRAINT "character_waivers_revocation" CHECK (("character_waivers"."revoked_at" IS NULL) = ("character_waivers"."revoked_by_profile_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "command_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"submitted_by_profile_id" uuid NOT NULL,
	"command_id" uuid NOT NULL,
	"command_type" text NOT NULL,
	"result_status" text NOT NULL,
	"result_payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"committed_state_version" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "command_receipts_command_unique" UNIQUE("campaign_id","submitted_by_profile_id","command_id"),
	CONSTRAINT "command_receipts_type_format" CHECK ("command_receipts"."command_type" ~ '^[a-z_]+(\.[a-z_]+)+$'),
	CONSTRAINT "command_receipts_status" CHECK ("command_receipts"."result_status" IN ('applied', 'rejected')),
	CONSTRAINT "command_receipts_applied_version" CHECK (("command_receipts"."result_status" = 'applied') = ("command_receipts"."committed_state_version" IS NOT NULL)),
	CONSTRAINT "command_receipts_version_positive" CHECK ("command_receipts"."committed_state_version" IS NULL OR "command_receipts"."committed_state_version" > 0)
);
--> statement-breakpoint
CREATE TABLE "game_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"state_version" bigint NOT NULL,
	"game_session_id" uuid,
	"scene_id" uuid,
	"actor_profile_id" uuid,
	"event_type" text NOT NULL,
	"audience" text DEFAULT 'party' NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "game_events_campaign_version_unique" UNIQUE("campaign_id","state_version"),
	CONSTRAINT "game_events_version_positive" CHECK ("game_events"."state_version" > 0),
	CONSTRAINT "game_events_type_format" CHECK ("game_events"."event_type" ~ '^[a-z_]+(\.[a-z_]+)+$'),
	CONSTRAINT "game_events_audience" CHECK ("game_events"."audience" IN ('party', 'dm', 'owner', 'custom')),
	CONSTRAINT "game_events_payload_is_object" CHECK (jsonb_typeof("game_events"."payload") = 'object')
);
--> statement-breakpoint
CREATE TABLE "game_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"state_version" bigint NOT NULL,
	"snapshot_schema_version" integer NOT NULL,
	"snapshot_data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "game_snapshots_campaign_version_unique" UNIQUE("campaign_id","state_version"),
	CONSTRAINT "game_snapshots_version" CHECK ("game_snapshots"."state_version" >= 0 AND "game_snapshots"."snapshot_schema_version" >= 1),
	CONSTRAINT "game_snapshots_data_is_object" CHECK (jsonb_typeof("game_snapshots"."snapshot_data") = 'object')
);
--> statement-breakpoint
CREATE TABLE "tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"scene_id" uuid NOT NULL,
	"layer_id" uuid NOT NULL,
	"actor_id" uuid,
	"image_asset_id" uuid,
	"label" text DEFAULT '' NOT NULL,
	"position_x" numeric(12, 4) DEFAULT '0.5' NOT NULL,
	"position_y" numeric(12, 4) DEFAULT '0.5' NOT NULL,
	"grid_q" integer,
	"grid_r" integer,
	"width_cells" numeric(10, 3) DEFAULT '1' NOT NULL,
	"height_cells" numeric(10, 3) DEFAULT '1' NOT NULL,
	"rotation_degrees" numeric(10, 3) DEFAULT '0' NOT NULL,
	"visibility" text DEFAULT 'party' NOT NULL,
	"vision_settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status_markers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"render_settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"is_locked" boolean DEFAULT false NOT NULL,
	"version" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tokens_label_length" CHECK (length("tokens"."label") <= 120),
	CONSTRAINT "tokens_size" CHECK ("tokens"."width_cells" IN (0.5, 1, 2, 3, 4) AND "tokens"."height_cells" IN (0.5, 1, 2, 3, 4)),
	CONSTRAINT "tokens_rotation" CHECK ("tokens"."rotation_degrees" >= 0 AND "tokens"."rotation_degrees" < 360),
	CONSTRAINT "tokens_visibility" CHECK ("tokens"."visibility" IN ('party', 'dm', 'conditional')),
	CONSTRAINT "tokens_version_nonnegative" CHECK ("tokens"."version" >= 0),
	CONSTRAINT "tokens_markers_is_array" CHECK (jsonb_typeof("tokens"."status_markers") = 'array')
);
--> statement-breakpoint
ALTER TABLE "campaign_members" ADD COLUMN "selected_actor_id" uuid;--> statement-breakpoint
ALTER TABLE "actors" ADD CONSTRAINT "actors_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actors" ADD CONSTRAINT "actors_owner_profile_id_profiles_id_fk" FOREIGN KEY ("owner_profile_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actors" ADD CONSTRAINT "actors_ruleset_id_rulesets_id_fk" FOREIGN KEY ("ruleset_id") REFERENCES "public"."rulesets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actors" ADD CONSTRAINT "actors_parent_same_campaign_fk" FOREIGN KEY ("parent_actor_id","campaign_id") REFERENCES "public"."actors"("id","campaign_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actors" ADD CONSTRAINT "actors_portrait_same_campaign_fk" FOREIGN KEY ("portrait_asset_id","campaign_id") REFERENCES "public"."assets"("id","campaign_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "character_reviews" ADD CONSTRAINT "character_reviews_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "character_reviews" ADD CONSTRAINT "character_reviews_reviewer_profile_id_profiles_id_fk" FOREIGN KEY ("reviewer_profile_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "character_reviews" ADD CONSTRAINT "character_reviews_actor_same_campaign_fk" FOREIGN KEY ("actor_id","campaign_id") REFERENCES "public"."actors"("id","campaign_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "character_waivers" ADD CONSTRAINT "character_waivers_issued_by_profile_id_profiles_id_fk" FOREIGN KEY ("issued_by_profile_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "character_waivers" ADD CONSTRAINT "character_waivers_revoked_by_profile_id_profiles_id_fk" FOREIGN KEY ("revoked_by_profile_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "character_waivers" ADD CONSTRAINT "character_waivers_member_fk" FOREIGN KEY ("campaign_id","profile_id") REFERENCES "public"."campaign_members"("campaign_id","profile_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "character_waivers" ADD CONSTRAINT "character_waivers_actor_same_campaign_fk" FOREIGN KEY ("actor_id","campaign_id") REFERENCES "public"."actors"("id","campaign_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "command_receipts" ADD CONSTRAINT "command_receipts_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "command_receipts" ADD CONSTRAINT "command_receipts_submitted_by_profile_id_profiles_id_fk" FOREIGN KEY ("submitted_by_profile_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_events" ADD CONSTRAINT "game_events_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_events" ADD CONSTRAINT "game_events_actor_profile_id_profiles_id_fk" FOREIGN KEY ("actor_profile_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_events" ADD CONSTRAINT "game_events_session_same_campaign_fk" FOREIGN KEY ("game_session_id","campaign_id") REFERENCES "public"."game_sessions"("id","campaign_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_events" ADD CONSTRAINT "game_events_scene_same_campaign_fk" FOREIGN KEY ("scene_id","campaign_id") REFERENCES "public"."scenes"("id","campaign_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_snapshots" ADD CONSTRAINT "game_snapshots_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tokens" ADD CONSTRAINT "tokens_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tokens" ADD CONSTRAINT "tokens_scene_same_campaign_fk" FOREIGN KEY ("scene_id","campaign_id") REFERENCES "public"."scenes"("id","campaign_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tokens" ADD CONSTRAINT "tokens_layer_same_scene_fk" FOREIGN KEY ("layer_id","scene_id") REFERENCES "public"."scene_layers"("id","scene_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tokens" ADD CONSTRAINT "tokens_actor_same_campaign_fk" FOREIGN KEY ("actor_id","campaign_id") REFERENCES "public"."actors"("id","campaign_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tokens" ADD CONSTRAINT "tokens_image_same_campaign_fk" FOREIGN KEY ("image_asset_id","campaign_id") REFERENCES "public"."assets"("id","campaign_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "actors_campaign_kind_idx" ON "actors" USING btree ("campaign_id","kind");--> statement-breakpoint
CREATE INDEX "actors_owner_idx" ON "actors" USING btree ("campaign_id","owner_profile_id");--> statement-breakpoint
CREATE INDEX "character_reviews_actor_idx" ON "character_reviews" USING btree ("actor_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "character_waivers_member_idx" ON "character_waivers" USING btree ("campaign_id","profile_id");--> statement-breakpoint
CREATE INDEX "command_receipts_recent_idx" ON "command_receipts" USING btree ("campaign_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "game_events_recent_idx" ON "game_events" USING btree ("campaign_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "game_snapshots_latest_idx" ON "game_snapshots" USING btree ("campaign_id","state_version" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "tokens_scene_idx" ON "tokens" USING btree ("scene_id");--> statement-breakpoint
CREATE INDEX "tokens_actor_idx" ON "tokens" USING btree ("campaign_id","actor_id");--> statement-breakpoint
ALTER TABLE "campaign_members" ADD CONSTRAINT "campaign_members_selected_actor_same_campaign_fk" FOREIGN KEY ("selected_actor_id","campaign_id") REFERENCES "public"."actors"("id","campaign_id") ON DELETE restrict ON UPDATE no action;
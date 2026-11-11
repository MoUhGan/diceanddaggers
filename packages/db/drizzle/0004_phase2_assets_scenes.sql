CREATE TABLE "asset_upload_intents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"created_by_profile_id" uuid NOT NULL,
	"intended_use" jsonb NOT NULL,
	"kind" text NOT NULL,
	"object_key" text NOT NULL,
	"declared_mime_type" text NOT NULL,
	"declared_byte_size" bigint NOT NULL,
	"declared_sha256" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"confirmed_asset_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "asset_upload_intents_object_key_unique" UNIQUE("object_key"),
	CONSTRAINT "asset_upload_intents_idempotency_unique" UNIQUE("created_by_profile_id","idempotency_key"),
	CONSTRAINT "asset_upload_intents_kind" CHECK ("asset_upload_intents"."kind" IN ('map', 'token', 'portrait', 'handout', 'prop', 'other')),
	CONSTRAINT "asset_upload_intents_mime" CHECK ("asset_upload_intents"."declared_mime_type" IN ('image/png', 'image/jpeg', 'image/webp', 'application/pdf')),
	CONSTRAINT "asset_upload_intents_size" CHECK ("asset_upload_intents"."declared_byte_size" > 0),
	CONSTRAINT "asset_upload_intents_sha_format" CHECK ("asset_upload_intents"."declared_sha256" IS NULL OR "asset_upload_intents"."declared_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "asset_upload_intents_status" CHECK ("asset_upload_intents"."status" IN ('pending', 'confirmed', 'expired', 'failed', 'cancelled')),
	CONSTRAINT "asset_upload_intents_confirmed_asset" CHECK (("asset_upload_intents"."status" = 'confirmed') = ("asset_upload_intents"."confirmed_asset_id" IS NOT NULL)),
	CONSTRAINT "asset_upload_intents_key_in_campaign" CHECK ("asset_upload_intents"."object_key" LIKE 'campaigns/' || "asset_upload_intents"."campaign_id"::text || '/%'),
	CONSTRAINT "asset_upload_intents_use_is_object" CHECK (jsonb_typeof("asset_upload_intents"."intended_use") = 'object')
);
--> statement-breakpoint
CREATE TABLE "assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"uploaded_by_profile_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"bucket" text NOT NULL,
	"object_key" text NOT NULL,
	"mime_type" text NOT NULL,
	"byte_size" bigint NOT NULL,
	"checksum_sha256" text,
	"image_width" integer,
	"image_height" integer,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "assets_object_key_unique" UNIQUE("object_key"),
	CONSTRAINT "assets_id_campaign_unique" UNIQUE("id","campaign_id"),
	CONSTRAINT "assets_kind" CHECK ("assets"."kind" IN ('map', 'token', 'portrait', 'handout', 'prop', 'other')),
	CONSTRAINT "assets_mime" CHECK ("assets"."mime_type" IN ('image/png', 'image/jpeg', 'image/webp', 'application/pdf')),
	CONSTRAINT "assets_byte_size" CHECK ("assets"."byte_size" > 0),
	CONSTRAINT "assets_checksum_format" CHECK ("assets"."checksum_sha256" IS NULL OR "assets"."checksum_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "assets_dimensions" CHECK (("assets"."image_width" IS NULL OR "assets"."image_width" > 0) AND ("assets"."image_height" IS NULL OR "assets"."image_height" > 0)),
	CONSTRAINT "assets_key_in_campaign" CHECK ("assets"."object_key" LIKE 'campaigns/' || "assets"."campaign_id"::text || '/%')
);
--> statement-breakpoint
CREATE TABLE "game_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"session_number" integer,
	"title" text NOT NULL,
	"status" text DEFAULT 'planned' NOT NULL,
	"started_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"summary" text DEFAULT '' NOT NULL,
	"dm_private_notes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by_profile_id" uuid NOT NULL,
	"version" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "game_sessions_id_campaign_unique" UNIQUE("id","campaign_id"),
	CONSTRAINT "game_sessions_status" CHECK ("game_sessions"."status" IN ('planned', 'live', 'ended')),
	CONSTRAINT "game_sessions_number_positive" CHECK ("game_sessions"."session_number" IS NULL OR "game_sessions"."session_number" > 0),
	CONSTRAINT "game_sessions_title_length" CHECK (length("game_sessions"."title") BETWEEN 1 AND 200)
);
--> statement-breakpoint
CREATE TABLE "scene_layers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"scene_id" uuid NOT NULL,
	"layer_key" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"default_visibility" text DEFAULT 'party' NOT NULL,
	"is_locked" boolean DEFAULT false NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "scene_layers_scene_key_unique" UNIQUE("scene_id","layer_key"),
	CONSTRAINT "scene_layers_id_scene_unique" UNIQUE("id","scene_id"),
	CONSTRAINT "scene_layers_key_format" CHECK ("scene_layers"."layer_key" ~ '^[a-z][a-z0-9_]{0,31}$'),
	CONSTRAINT "scene_layers_visibility" CHECK ("scene_layers"."default_visibility" IN ('party', 'dm')),
	CONSTRAINT "scene_layers_gm_is_dm" CHECK ("scene_layers"."layer_key" <> 'gm' OR "scene_layers"."default_visibility" = 'dm')
);
--> statement-breakpoint
CREATE TABLE "scene_objects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"scene_id" uuid NOT NULL,
	"layer_id" uuid NOT NULL,
	"asset_id" uuid,
	"kind" text NOT NULL,
	"transform" jsonb NOT NULL,
	"properties" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"visibility" text DEFAULT 'party' NOT NULL,
	"version" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "scene_objects_kind" CHECK ("scene_objects"."kind" IN ('prop', 'pin', 'shape', 'text', 'drawing')),
	CONSTRAINT "scene_objects_visibility" CHECK ("scene_objects"."visibility" IN ('party', 'dm')),
	CONSTRAINT "scene_objects_transform_is_object" CHECK (jsonb_typeof("scene_objects"."transform") = 'object'),
	CONSTRAINT "scene_objects_version_nonnegative" CHECK ("scene_objects"."version" >= 0)
);
--> statement-breakpoint
CREATE TABLE "scenes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"name" text NOT NULL,
	"background_asset_id" uuid,
	"grid_type" text DEFAULT 'square' NOT NULL,
	"hex_orientation" text,
	"grid_cell_px" numeric(12, 4) DEFAULT '50' NOT NULL,
	"grid_offset_x" numeric(12, 4) DEFAULT '0' NOT NULL,
	"grid_offset_y" numeric(12, 4) DEFAULT '0' NOT NULL,
	"width_px" integer NOT NULL,
	"height_px" integer NOT NULL,
	"grid_units_per_cell" numeric(12, 4) DEFAULT '5' NOT NULL,
	"grid_unit_label" text DEFAULT 'ft' NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_archived" boolean DEFAULT false NOT NULL,
	"version" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "scenes_id_campaign_unique" UNIQUE("id","campaign_id"),
	CONSTRAINT "scenes_name_length" CHECK (length("scenes"."name") BETWEEN 1 AND 120),
	CONSTRAINT "scenes_grid_type" CHECK ("scenes"."grid_type" IN ('square', 'hex')),
	CONSTRAINT "scenes_hex_orientation" CHECK (("scenes"."grid_type" = 'hex') = ("scenes"."hex_orientation" IS NOT NULL) AND ("scenes"."hex_orientation" IS NULL OR "scenes"."hex_orientation" IN ('pointy', 'flat'))),
	CONSTRAINT "scenes_grid_cell" CHECK ("scenes"."grid_cell_px" > 0),
	CONSTRAINT "scenes_size" CHECK ("scenes"."width_px" > 0 AND "scenes"."height_px" > 0),
	CONSTRAINT "scenes_units_per_cell" CHECK ("scenes"."grid_units_per_cell" > 0),
	CONSTRAINT "scenes_unit_label" CHECK (length("scenes"."grid_unit_label") BETWEEN 1 AND 16),
	CONSTRAINT "scenes_version_nonnegative" CHECK ("scenes"."version" >= 0)
);
--> statement-breakpoint
ALTER TABLE "asset_upload_intents" ADD CONSTRAINT "asset_upload_intents_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_upload_intents" ADD CONSTRAINT "asset_upload_intents_created_by_profile_id_profiles_id_fk" FOREIGN KEY ("created_by_profile_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_upload_intents" ADD CONSTRAINT "asset_upload_intents_asset_same_campaign_fk" FOREIGN KEY ("confirmed_asset_id","campaign_id") REFERENCES "public"."assets"("id","campaign_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_uploaded_by_profile_id_profiles_id_fk" FOREIGN KEY ("uploaded_by_profile_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_sessions" ADD CONSTRAINT "game_sessions_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_sessions" ADD CONSTRAINT "game_sessions_created_by_profile_id_profiles_id_fk" FOREIGN KEY ("created_by_profile_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scene_layers" ADD CONSTRAINT "scene_layers_scene_same_campaign_fk" FOREIGN KEY ("scene_id","campaign_id") REFERENCES "public"."scenes"("id","campaign_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scene_objects" ADD CONSTRAINT "scene_objects_scene_same_campaign_fk" FOREIGN KEY ("scene_id","campaign_id") REFERENCES "public"."scenes"("id","campaign_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scene_objects" ADD CONSTRAINT "scene_objects_layer_same_scene_fk" FOREIGN KEY ("layer_id","scene_id") REFERENCES "public"."scene_layers"("id","scene_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scene_objects" ADD CONSTRAINT "scene_objects_asset_same_campaign_fk" FOREIGN KEY ("asset_id","campaign_id") REFERENCES "public"."assets"("id","campaign_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scenes" ADD CONSTRAINT "scenes_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scenes" ADD CONSTRAINT "scenes_background_same_campaign_fk" FOREIGN KEY ("background_asset_id","campaign_id") REFERENCES "public"."assets"("id","campaign_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "asset_upload_intents_expiry_idx" ON "asset_upload_intents" USING btree ("status","expires_at");--> statement-breakpoint
CREATE INDEX "assets_campaign_kind_idx" ON "assets" USING btree ("campaign_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "game_sessions_number_idx" ON "game_sessions" USING btree ("campaign_id","session_number") WHERE "game_sessions"."session_number" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "game_sessions_recent_idx" ON "game_sessions" USING btree ("campaign_id","started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "scene_objects_scene_idx" ON "scene_objects" USING btree ("scene_id","layer_id");--> statement-breakpoint
CREATE INDEX "scenes_campaign_idx" ON "scenes" USING btree ("campaign_id","sort_order");--> statement-breakpoint
ALTER TABLE "campaign_state" ADD CONSTRAINT "campaign_state_active_scene_same_campaign_fk" FOREIGN KEY ("active_scene_id","campaign_id") REFERENCES "public"."scenes"("id","campaign_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_state" ADD CONSTRAINT "campaign_state_active_session_same_campaign_fk" FOREIGN KEY ("active_game_session_id","campaign_id") REFERENCES "public"."game_sessions"("id","campaign_id") ON DELETE restrict ON UPDATE no action;
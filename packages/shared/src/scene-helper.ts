import { z } from 'zod';

/**
 * The scene helper (owner request 2026-11-24): a DM-only AI in a scene's side panel.
 *   plan  — draft the scene: name, description, read-aloud, DM notes, monsters, traps, loot
 *   room  — at the table: describe this room in a few vivid lines
 *   npc   — at the table: a quick NPC (name, look, want, secret)
 *   fight — at the table: a quick fight that suits this spot and the party
 * Nothing is shown to players or saved until the DM accepts it (`…/helper/apply`).
 */
export const SCENE_HELPER_MODES = ['plan', 'room', 'npc', 'fight'] as const;
export type SceneHelperMode = (typeof SCENE_HELPER_MODES)[number];

export const SceneHelperRequest = z
  .object({
    mode: z.enum(SCENE_HELPER_MODES),
    ask: z.string().trim().max(800).default(''),
  })
  .strict();
export type SceneHelperRequest = z.input<typeof SceneHelperRequest>;

export const SceneDraft = z
  .object({
    name: z.string().max(120),
    description: z.string().max(4000),
    readAloud: z.string().max(4000),
    dmNotes: z.string().max(4000),
    /** Like a story encounter: "3 Goblins, 1 Bugbear". */
    monsters: z.string().max(400),
  })
  .strict();
export type SceneDraft = z.infer<typeof SceneDraft>;

export const SceneHelperReply = z
  .object({
    data: z
      .object({
        mode: z.enum(SCENE_HELPER_MODES),
        draft: SceneDraft,
      })
      .strict(),
    meta: z.object({ requestId: z.string() }).strict(),
  })
  .strict();
export type SceneHelperReply = z.infer<typeof SceneHelperReply>;

/**
 * Save the accepted parts into the scene's place in the story (made in the current chapter
 * if the scene has none yet). `notes` is ADDED to the DM notes; monsters are staged hidden.
 */
export const SceneHelperApply = z
  .object({
    name: z.string().trim().max(120).optional(),
    description: z.string().max(4000).optional(),
    readAloud: z.string().max(4000).optional(),
    notes: z.string().max(4000).optional(),
    monsters: z.string().max(400).optional(),
  })
  .strict();
export type SceneHelperApply = z.input<typeof SceneHelperApply>;

export const SceneHelperApplied = z
  .object({
    data: z.object({ monsters: z.number().int(), version: z.number().int() }).strict(),
    meta: z.object({ requestId: z.string() }).strict(),
  })
  .strict();

/** `POST …/scenes/:sceneId/paint`: an AI-painted map picture (PNG), for the DM to upload. */
export const ScenePaintRequest = z.object({ ask: z.string().trim().max(600).default('') }).strict();
export const ScenePaintReply = z
  .object({
    data: z.object({ pngBase64: z.string().min(1) }).strict(),
    meta: z.object({ requestId: z.string() }).strict(),
  })
  .strict();

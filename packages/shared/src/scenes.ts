import { z } from 'zod';
import { CampaignName } from './campaigns';
import { SceneStarts, StartSpot } from './scene-starts';

/**
 * Scene contracts (API_CONTRACTS.md §6.2–§6.3, MAP_ENGINE.md, DATABASE_SCHEMA.md §4.2–§4.3)
 * — T2.26. Square grids only in Phase 2; hex is accepted by the schema but refused by
 * the API until Phase 5. Positions use the center anchor (ADR-047).
 */

export const SCENE_MAX_SIDE_PX = 16384;
export const GRID_CELL_MIN_PX = 8;
export const GRID_CELL_MAX_PX = 512;

/** Built-in layers created with every scene. `gm` is DM-only and never sent to players. */
export const DEFAULT_LAYERS = [
  { key: 'background', sortOrder: 0, defaultVisibility: 'party', isLocked: true },
  { key: 'objects', sortOrder: 10, defaultVisibility: 'party', isLocked: false },
  { key: 'tokens', sortOrder: 20, defaultVisibility: 'party', isLocked: false },
  { key: 'gm', sortOrder: 30, defaultVisibility: 'dm', isLocked: false },
] as const;

const finite = (min: number, max: number) => z.number().finite().min(min).max(max);

export const GridInput = z
  .object({
    type: z.enum(['square', 'hex']).default('square'),
    hexOrientation: z.enum(['pointy', 'flat']).nullable().optional(),
    cellPixels: finite(GRID_CELL_MIN_PX, GRID_CELL_MAX_PX).default(50),
    originX: finite(-GRID_CELL_MAX_PX, GRID_CELL_MAX_PX).default(0),
    originY: finite(-GRID_CELL_MAX_PX, GRID_CELL_MAX_PX).default(0),
    unitsPerCell: finite(0.01, 1000).default(5),
    unitLabel: z.string().trim().min(1).max(16).optional(),
  })
  .strict()
  .superRefine((g, ctx) => {
    if (g.type === 'hex') {
      ctx.addIssue({
        code: 'custom',
        path: ['type'],
        message: 'Hex grids arrive in a later update. Use a square grid for now.',
      });
    }
    if (g.hexOrientation) {
      ctx.addIssue({
        code: 'custom',
        path: ['hexOrientation'],
        message: 'Only hex grids have an orientation.',
      });
    }
  });

export const Dimensions = z
  .object({
    widthPixels: z.number().int().min(1).max(SCENE_MAX_SIDE_PX),
    heightPixels: z.number().int().min(1).max(SCENE_MAX_SIDE_PX),
  })
  .strict();

/** `POST …/scenes`. Dimensions may be omitted when a background image supplies them. */
export const CreateSceneRequest = z
  .object({
    name: CampaignName,
    backgroundAssetId: z.uuid().nullable().default(null),
    grid: GridInput.default({
      type: 'square',
      cellPixels: 50,
      originX: 0,
      originY: 0,
      unitsPerCell: 5,
    }),
    dimensions: Dimensions.optional(),
    sortOrder: z.number().int().min(0).max(100_000).optional(),
  })
  .strict();
export type CreateSceneRequest = z.input<typeof CreateSceneRequest>;
export type CreateSceneBody = z.output<typeof CreateSceneRequest>;

/** `PATCH …/scenes/:id` — partial; grid fields merge onto the current grid. */
export const UpdateSceneRequest = z
  .object({
    name: CampaignName.optional(),
    backgroundAssetId: z.uuid().nullable().optional(),
    grid: z
      .object({
        cellPixels: finite(GRID_CELL_MIN_PX, GRID_CELL_MAX_PX).optional(),
        originX: finite(-GRID_CELL_MAX_PX, GRID_CELL_MAX_PX).optional(),
        originY: finite(-GRID_CELL_MAX_PX, GRID_CELL_MAX_PX).optional(),
        unitsPerCell: finite(0.01, 1000).optional(),
        unitLabel: z.string().trim().min(1).max(16).optional(),
      })
      .strict()
      .optional(),
    dimensions: Dimensions.optional(),
    sortOrder: z.number().int().min(0).max(100_000).optional(),
    archived: z.boolean().optional(),
    /** Start spots (owner request 2026-12-16); null clears one back to the default. */
    starts: z
      .object({ heroes: StartSpot.nullable().optional(), enemies: StartSpot.nullable().optional() })
      .strict()
      .optional(),
  })
  .strict()
  .refine((b) => Object.values(b).some((v) => v !== undefined), { message: 'Nothing to update.' });
export type UpdateSceneRequest = z.input<typeof UpdateSceneRequest>;
export type UpdateSceneBody = z.output<typeof UpdateSceneRequest>;

export const SceneLayer = z
  .object({
    id: z.uuid(),
    key: z.string(),
    sortOrder: z.number().int(),
    defaultVisibility: z.enum(['party', 'dm']),
    isLocked: z.boolean(),
  })
  .strict();

export const SceneGrid = z
  .object({
    type: z.enum(['square', 'hex']),
    hexOrientation: z.enum(['pointy', 'flat']).nullable(),
    cellPixels: z.number(),
    originX: z.number(),
    originY: z.number(),
    unitsPerCell: z.number(),
    unitLabel: z.string(),
  })
  .strict();

/** A scene as this viewer may see it. Players never receive the `gm` layer. */
/** Fog lite (MVP-4): a revealed rectangle in whole grid cells (x, y = top-left cell). */
export const FogRect = z
  .object({
    id: z.string().min(1).max(40),
    x: z.number().int().min(-1000).max(10_000),
    y: z.number().int().min(-1000).max(10_000),
    w: z.number().int().min(1).max(1000),
    h: z.number().int().min(1).max(1000),
  })
  .strict();
export type FogRect = z.infer<typeof FogRect>;
export const SceneFog = z.object({ enabled: z.boolean(), reveals: z.array(FogRect) }).strict();
export type SceneFog = z.infer<typeof SceneFog>;

export const Scene = z
  .object({
    id: z.uuid(),
    name: z.string(),
    backgroundAssetId: z.uuid().nullable(),
    grid: SceneGrid,
    dimensions: z
      .object({ widthPixels: z.number().int(), heightPixels: z.number().int() })
      .strict(),
    sortOrder: z.number().int(),
    isArchived: z.boolean(),
    isActive: z.boolean(),
    layers: z.array(SceneLayer),
    fog: SceneFog,
    /** Hero and enemy start spots: DM side only (players' views leave it out). */
    starts: SceneStarts.optional(),
    version: z.number().int().nonnegative(),
    updatedAt: z.string(),
  })
  .strict();
export type Scene = z.infer<typeof Scene>;

export const SceneListResponse = z
  .object({ data: z.array(Scene), meta: z.object({ requestId: z.string() }).strict() })
  .strict();
export type SceneListResponse = z.infer<typeof SceneListResponse>;

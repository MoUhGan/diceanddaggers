import { z } from 'zod';
import { BackpackItemFields, Purse } from './backpack';
import { CharacterBuildSchema, CharacterFields, LevelEntrySchema } from './characters';

/**
 * A character saved as a file (owner request 2026-11-24): "⬇ Download character" on a sheet,
 * "⇪ Import" in Your characters. Plain JSON the player keeps; the server re-checks everything
 * on import (builder rules, every level-up, item limits) and the result is always a draft.
 */
export const CHARACTER_FILE_FORMAT = 'dice-and-daggers-character';
export const CHARACTER_FILE_MAX_BYTES = 512 * 1024;

export const CharacterFileFields = CharacterFields.omit({
  portraitAssetId: true,
  hpCurrent: true,
  tempHp: true,
})
  .extend({ name: CharacterFields.shape.name.unwrap() })
  .strict();

export const CharacterFile = z
  .object({
    format: z.literal(CHARACTER_FILE_FORMAT),
    version: z.literal(1),
    exportedAt: z.string().max(40),
    character: z
      .object({
        fields: CharacterFileFields,
        build: CharacterBuildSchema.optional(),
        levels: z.array(LevelEntrySchema).max(19).optional(),
        items: z.array(BackpackItemFields).max(300).optional(),
        coins: Purse.optional(),
      })
      .strict(),
  })
  .strict();
export type CharacterFile = z.infer<typeof CharacterFile>;

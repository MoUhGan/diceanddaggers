import { z } from 'zod';

/**
 * Campaign homebrew (owner request 2026-11-17): classes and species the DM writes for one
 * campaign, usable in the character builder and the level-up wizard. Readable by every
 * member (players build with it); only the DM edits. Mirrors `HomebrewContent` in
 * @vtt/game-engine.
 */

const Ability = z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']);
const Name = z.string().trim().min(1).max(60);
const Text = z.string().trim().max(1500);
const HbId = z.string().regex(/^hb-[a-z0-9-]{1,36}$/);
const Feature = z.object({ name: Name, summary: Text }).strict();
const LevelFeature = z
  .object({ level: z.number().int().min(2).max(20), name: Name, text: Text })
  .strict();

export const HomebrewClass = z
  .object({
    id: HbId.optional(),
    name: Name,
    primary: Ability,
    hitDie: z.union([z.literal(6), z.literal(8), z.literal(10), z.literal(12)]),
    saves: z.array(Ability).length(2),
    skillCount: z.number().int().min(0).max(4),
    /** Empty = any skill. */
    skills: z.array(z.string().min(1).max(40)).max(18),
    armor: z
      .object({ light: z.boolean(), medium: z.boolean(), heavy: z.boolean(), shield: z.boolean() })
      .strict(),
    weapons: z.string().trim().max(120),
    tools: z.string().trim().max(120),
    features: z.array(Feature).max(8),
    spellcasting: z
      .object({
        ability: Ability,
        list: z.string().min(1).max(40),
        progression: z.enum(['full', 'half']),
        cantrips: z.number().int().min(0).max(4),
      })
      .strict()
      .nullable(),
    levelFeatures: z.array(LevelFeature).max(60),
    subclasses: z
      .array(
        z
          .object({
            id: HbId.optional(),
            name: Name,
            summary: Text,
            features: z.array(LevelFeature).max(20),
          })
          .strict(),
      )
      .max(6),
    startingItems: z.array(z.string().trim().min(1).max(60)).max(12),
    startingGold: z.number().int().min(0).max(1000),
  })
  .strict();
export type HomebrewClass = z.infer<typeof HomebrewClass>;

export const HomebrewSpecies = z
  .object({
    id: HbId.optional(),
    name: Name,
    size: z.enum(['small', 'medium']),
    speed: z.number().int().min(10).max(60),
    darkvision: z.number().int().min(0).max(120),
    traits: z.array(Feature).max(8),
    skillChoice: z.array(z.string().min(1).max(40)).max(18),
    hpPerLevel: z.union([z.literal(0), z.literal(1)]),
  })
  .strict();
export type HomebrewSpecies = z.infer<typeof HomebrewSpecies>;

export const HomebrewDoc = z
  .object({
    classes: z.array(HomebrewClass).max(20),
    species: z.array(HomebrewSpecies).max(20),
  })
  .strict();
export type HomebrewDoc = z.infer<typeof HomebrewDoc>;

/** Stored/returned form: every class, subclass and species has its id. */
export type HomebrewSaved = {
  classes: (Omit<HomebrewClass, 'id' | 'subclasses'> & {
    id: string;
    subclasses: (HomebrewClass['subclasses'][number] & { id: string })[];
  })[];
  species: (HomebrewSpecies & { id: string })[];
};

/** Give new entries stable ids (`hb-…`). */
export function withHomebrewIds(doc: HomebrewDoc, newId: () => string): HomebrewSaved {
  return {
    classes: doc.classes.map((c) => ({
      ...c,
      id: c.id ?? `hb-${newId()}`,
      subclasses: c.subclasses.map((s) => ({ ...s, id: s.id ?? `hb-${newId()}` })),
    })),
    species: doc.species.map((s) => ({ ...s, id: s.id ?? `hb-${newId()}` })),
  };
}

export const SaveHomebrewRequest = z.object({ homebrew: HomebrewDoc }).strict();
export const HomebrewResponse = z
  .object({
    data: z.object({ homebrew: HomebrewDoc, version: z.number().int() }).strict(),
    meta: z.object({ requestId: z.string() }).strict(),
  })
  .strict();
export type HomebrewResponse = {
  data: { homebrew: HomebrewSaved; version: number };
  meta: { requestId: string };
};

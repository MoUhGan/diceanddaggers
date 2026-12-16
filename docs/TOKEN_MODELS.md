# 3D token figures

Owner request 2026-12-16. Tokens can show a small animated 3D figure instead of a flat
picture. This note covers how it works, how models get into the library, what is in it today,
and what is missing.

## How it works

- **Library:** `apps/web/public/assets/models/` holds the GLB files, `manifest.json` and
  `CREDITS.md`. It is served by the web app like any other static file. These are public,
  openly licensed art, not campaign data, so they do not go into the private object store.
- **Contract:** `packages/shared/src/token-models.ts` defines the manifest schema, the size
  classes (Tiny ½, Small/Medium 1, Large 2, Huge 3, Gargantuan 4 squares), the six actions
  (idle, walk, run, attack, hit, death), the accepted licences and the size limits.
  `token-model-catalog.ts` (generated) is the id → category list the server checks against.
- **Saving the choice:** the figure is stored on the token as `tokens.render_settings.modelId`
  (an existing jsonb column, so there is no migration). It goes out to everyone who can already
  see the token, in snapshots and live token events. Hidden tokens stay hidden, figure
  included.
- **Who may choose:**
  - The DM side can give any token any figure. Picking one also sets the token to the model's
    size.
  - A player can give only their own unlocked token a **hero** figure.
  - Unknown ids are refused (`VALIDATION_FAILED`), and anything else a player tries is
    `FORBIDDEN`.
  - Placing your character on a new scene keeps the figure you chose last.
- **Drawing:** the web app (`apps/web/src/features/map/token-models/`) uses Three.js.
  - One hidden WebGL renderer draws each figure into its own small canvas. The PixiJS map
    shows that canvas as a sprite on the token, so the map engine, fog, selection and hit
    testing are unchanged.
  - GLB files are downloaded once and cached. Each token gets its own cloned skeleton, so
    every figure animates on its own.
  - Animations come from what happens on the table: a move plays walk (run for long moves)
    and turns the figure to face where it went, an attack in the combat log plays attack, a
    loss of HP plays hit, and down or dead plays death.
  - Missing clips fall back (run uses walk; otherwise the figure stands still).
- **Performance:**
  - Idle figures redraw at 12 fps and figures doing something at 30 fps. At most 10 are drawn
    per frame, and nothing is drawn while the tab is hidden.
  - Models nobody uses are unloaded after 60 s.
  - The DM's token panel shows draws per second, ms per draw, triangles and loaded models.
  - Every device has a "Show 3D figures on this device" switch. With it off, tokens are flat
    as before.
- **Preview:** `/dev/models` (development only) shows every figure at its size, with buttons
  for each action.

## Adding models

1. Download the pack and record where its licence is stated.
2. Add it to `scripts/art/model-sources.json`: the pack with its licence and evidence, each
   model's id (`hero-`, `enemy-` or `boss-` prefix), size, and its animation map or shared
   animation set.
3. Run `node scripts/art/import-models.mjs "<folder with the packs>"`. For every file it:
   - checks the GLB itself: format, triangles, that it is self-contained, and that it needs
     no decoders we do not ship (Draco, meshopt, KTX2, WebP, AVIF);
   - checks the licence (CC0, CC-BY 3.0/4.0 or MIT, with evidence);
   - checks the size (aim for 1 MB; at most 3 MB, or 6 MB for bosses);
   - checks that every mapped animation exists.
4. Files that pass are copied into the library. Failures go to `<packs>/quarantine/` with the
   reason and are never copied. The script also rewrites `manifest.json`, `CREDITS.md`,
   `token-model-catalog.ts` and an `import-report.md` in the packs folder.
5. Look at the new models at `/dev/models`, and fix any rotation or scale in the sources file.

## Library today (24 models, 12.6 MB in the repo)

All CC0, so no attribution is required (it is credited anyway in `CREDITS.md`):

- **KayKit Adventurers 2.0** (Kay Lousberg): Knight, Barbarian, Mage, Ranger, Rogue, Hooded
  Rogue. Their animations come from the shared **KayKit Character Animations 1.1** files.
- **KayKit Skeletons 1.1:** Skeleton Warrior, Mage, Rogue, Minion.
- **Quaternius Ultimate Monsters:** Orc, Demon, Blue Demon (L), Yeti (L), Giant Frog,
  Shadow Imp, Skull Bat (S), Crowned Gargoyle (L), Dragon Wyrmling, Slime (S), Spiked Slime
  (S), Myconid (S). Bosses: Dragon (Huge), Mushroom King (L).

Every model is under 1 MB (75–513 kB, 1.5k–8.9k triangles). The three shared animation sets
are 2.5–2.8 MB each and download once.

## Missing or limited (not in the library)

- **Hero weapons:** KayKit heroes hold nothing. Their weapons are separate `.gltf` files that
  would need attaching to the hand bones.
- **Heroes:** no druid, cleric, monk, bard or paladin look. No ancestries (all heroes are
  human-looking).
- **Common enemies:** no goblin, kobold, wolf, spider, bandit, troll, ogre, giant, zombie or
  undead beyond the skeletons, and no Gargantuan figure.
- **Style:** the Quaternius monsters are rounder and cuter than the KayKit figures.
- **Animations:** most Quaternius models have no run (they walk), and their clip sets differ
  from KayKit's.
- **Facing:** the Mushroom King reads as seen from behind at the default camera.
- **Older browser tests:** `tests/e2e/tokens.spec.ts`, `live-table.spec.ts` and
  `place-own.spec.ts` stop at the new-campaign page, which now starts with a story choice
  instead of a name field. This was already the case before this work.

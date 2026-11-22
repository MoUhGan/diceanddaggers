Resume Dice & Daggers (the D&D VTT) in C:\Users\Morga\downloads\DD_Game — LOCAL stage, MVP fast track (PHASES.md §4, TASKS.md §4C).

State when we stopped (2026-11-20):
- Last commit: see `git log -1`. Nothing pushed (Gate B not approved). No Railway.
- Owner tests in the browser; do NOT write/run E2E (memory lean-testing-mvp). Small integration tests only, mainly for secrets.
- After a reboot: `pnpm services:start` (SeaweedFS + Mailpit don't auto-start), then `pnpm dev`.
- Dev DB migrated through 0026 (take `pnpm backup` before each migration). Test DB: `pnpm db:migrate:test`.
- Last full run (2026-11-20): unit 345, integration 418 pass; lint, typecheck, build clean; format clean after fixing apps/web/src/lib/account-audit.int.test.ts.

Done since 2026-11-18 (details in TASKS.md §4C "Extras"):
- Leveling (0013), level-up wizard 2–20, homebrew (0014), Tinkerer/Forged, class + character portraits, class shared with the party.
- Combat at the table (0015–0026): initiative, conditions, temp HP, templates, slots/rests, 3D dice, movement + action limits, one-click actions, turn panel with newcomer checklist, rule prompts, battle log in chat, undo, roll requests, auto-balance, dying/death, death screen + obituary, Memorial, Revive, fight end (auto + 🏁 End).
- Combat tab redesign A–D done; layout pass: full-screen table, one-screen pages, ☰ Menu, no underlines, renamed Dice & Daggers.

Owner to browser-test: death screen, Memorial, Revive, fight end / 🏁 End, new Characters / Scenes / Story pages.

Open owner decisions:
- Combat phase E (clean-up pass: strip/banner/tab repeating the active creature; player + spectator views) — ask before starting.
- Potions: rules edition is SRD 5.2.1 (2024 rules, TASKS.md decision 2026-11-11), where drinking a potion is a Bonus Action; the game still treats it as an Action. Confirm, then switch.
- Rename Tinkerer to Artificer in-app?
- Feats instead of ASI are not modelled.

Possible next: player journal/quest log, AI backstory help in the builder, then release gates (Gate A needs the owner's go-ahead; B/C/D each need explicit approval; Git provider/repo/visibility still open).

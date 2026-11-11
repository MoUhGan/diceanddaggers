# Phase 1 gate — evidence and owner demo (T1.21)

> **Stage:** LOCAL · **Prepared:** 2026-11-11 · **Status:** **VERIFIED — owner approved 2026-11-11**
> No remote Git push, no Railway, no Supabase. Phase 2 starts only after the owner approves below.

## 1. Exit criteria → evidence

Every row was verified by tests that actually ran and passed on 2026-11-11. The final full run was on commit `9d954a7`: lint, format and typecheck clean; 156 unit, 146 integration and 39 E2E tests.

| PHASES.md exit criterion | Evidence (tests that ran) |
|---|---|
| One account can create two independent campaigns and sees only campaigns it belongs to | `campaign-list.int` (owner/member/outsider views; deleted hidden); `campaign-lifecycle.int` (several campaigns per owner); `world.int` + `authorization-matrix.int` (Alice: A = dm, B = player; Erin sees only B); E2E `campaign-dashboard`, `campaign-lifecycle` |
| A separate player and co-DM can join with valid invites; revoked and expired codes fail | `redeem.int` (join with invited role; 9 kinds of unusable code all give one generic 404); `authorization-matrix.int` API-007; E2E `join` (real browser, real confirmation email); `persistence.int` scenario (players, spectator and co-DM join) |
| Player/spectator requests cannot edit owner-only settings via direct API calls | `authorization-matrix.int` (API-005; Drew read-only; Bob/Alice no spillover; Carmen without grants); `campaign-lifecycle.int`; `members.int`; `invites.int`. All are direct requests with no UI involved |
| Revoking membership and logging out both deny subsequent privileged operations | `authorization-matrix.int` API-009 (removal and demotion take effect on the next request); API-003 (logged-out and expired sessions); `revocation.int` (socket evicted; session deleted → socket revoked); E2E `revocation` (sign-out in tab 2 ends tab 1's live connection in ~6 s) |
| Campaign changes persist after refresh, sign-out and a **local API/app restart** | `persistence.int` (real server process stopped and restarted → 25/25 views identical; sign-out → sign-in identical); **PostgreSQL restart drill PASS** (start time 2026-11-10T23:13:38Z → 2026-11-11T12:25:17Z, 25/25 identical); E2E reload checks (`table-profile`, `campaign-lifecycle`, `members`) |
| **Release gate:** only authorized campaign members can reach the next phase's game rooms | Socket handshake requires a verified token and an active session (T1.08). Idle sockets are re-checked every 15 s (T1.17). Removal, archive and delete evict a member's sockets from `campaign:<id>` rooms (T1.17, wired before any room exists). Every REST route goes through the shared policy layer, and the server refuses to start with an undeclared route (T1.16). Phase 2's `campaign.join` must call `requireCampaignAccess`; that's noted for Phase 2 |

## 2. Work packages

| WP | Tasks | Commits |
|---|---|---|
| P1-01 Accounts | T1.01–T1.05 | e7b68dd … 128fe49 |
| P1-02 Dashboards | T1.06–T1.11 (game-access keys, token bridge, `/api/me`, shell, dashboard) | e311387 … 5f0c8f5 |
| P1-03 Campaign lifecycle | T1.12 | 563cffc |
| P1-04 Memberships | T1.13 | ff2512e |
| P1-05 Invitations | T1.14, T1.15 | e8a894f, 378e341 |
| P1-06 Server authorization | T1.16, T1.17 | 51851ce, 8f7e274 |
| P1-07 Security tests | T1.18–T1.20 | eaa5ab7, df24214, 9d954a7 |

Details and evidence for each task: `TASKS.md` §4A. Implementation notes: `API_CONTRACTS.md` §4–§5 and `AUTH_AND_PERMISSIONS.md` §7.1–§7.2. Of the 16 AUTH §13.2 checklist items in Phase 1 scope, all 16 are ticked with test references.

## 3. Known limits and deliberate deferrals

- **Campaign rooms:** live rooms are first joined in Phase 2 (`campaign.join`). Room eviction and the 15-second recheck already exist and are tested.
- **Fixture scope:** the §13.1 fixture covers accounts, campaigns, memberships and invites. Scenes, tokens, notes, rolls and handouts get added in their own phases. AUTH §13.2 items that need those features stay open.
- **Single process:** the redeem attempt limiter and socket revalidation run in-process. That's correct for one game-api instance; multiple hosted replicas would need shared state (a Gate C note).
- **Migrations:** none were added in T1.10–T1.21. The dev database reports `applied 0 (none pending); 4 recorded`.
- **Correction on record:** T1.10's commit (cb7f680) had one lint error, which was fixed in T1.11 (see CHANGELOG).

## 4. Owner decisions still open (none block Phase 1)

1. **Backup targets:** confirm the targets in `docs/LOCAL_RECOVERY.md` (open since Phase 0).
2. **Restore window:** 30 days for deleted campaigns (the spec's proposal).
3. **Invite limits:** max 20 uses per invite, 20 new invites per person per hour, 25 open invites per campaign; redeem attempts 10 per account and 30 per IP every 10 minutes; a pending invite is kept on the device for 1 hour.
4. **Former members:** someone you removed can rejoin through any still-open invite link (revoke links to prevent that).
5. **Landing page:** after sign-in you land on `/profile`; this could be changed to `/campaigns`.
6. **Profile preferences:** the five preference options I picked (theme, reduced motion, dice animation, map quality, distance units).

## 5. Owner demo: two browsers, about 10 minutes

Use your normal browser for the **DM** and a private/incognito window for the **player**, so they're separate accounts. Confirmation emails go to the local inbox at <http://127.0.0.1:8025> (Mailpit).

1. **Start everything:** `pnpm services:start`, then `pnpm dev`. Open <http://localhost:3000>.
2. **DM (normal window):**
   1. Create an account and confirm it from the Mailpit inbox.
   2. Go to Campaigns → Create Campaign, then Activate campaign.
   3. Create a second campaign too. Both show on your dashboard.
3. **DM:** on the first campaign's page, go to Invitations → Join as *Player* → Create invitation link → Copy link.
4. **Player (private window):** paste the link.
   1. You'll see "Sign in or create an account". Create an account (a different email).
   2. Confirm it from Mailpit. You come back to `/join`.
   3. Click **Join campaign**, then **Open campaign**.
5. **Check isolation:** the player's dashboard shows only that one campaign, not your second one.
6. **Roles:**
   1. DM: Members → Manage the player → Role: *Spectator* → Save. The player reloads and sees *Spectator*.
   2. The player has no Manage, Invite or Edit controls.
7. **Revocation:**
   1. DM: Invitations → **Revoke** the link.
   2. In another private window, try the link again. You get "This invitation link is not valid any more", with no campaign name shown.
8. **Removal:** DM: Members → Manage → **Remove from campaign**. The player reloads and sees "Campaign not found".
9. **Restart:**
   1. Stop `pnpm dev` with Ctrl+C, then start it again.
   2. As the DM, reload: both campaigns, the settings and the member list are all still there.
   3. Optionally, restart PostgreSQL from an admin PowerShell (`Restart-Service postgresql-x64-17`) and reload again.

If anything in the demo doesn't match, tell me what you saw. Phase 1 stays open until it's fixed and re-verified.

## 6. Owner approval

- [x] **Owner approves Phase 1 as complete and authorizes starting Phase 2 (local only).** Approved by: owner, in session (“looks good and works … move on”) after running the demo on the local dev servers. Date: 2026-11-11

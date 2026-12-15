# LayerNet Milestone B Plan v1

**Date:** 2026-12-03. **Basis:** pre-implementation review at `main` `3e1f7ef`. **Purpose:** records the owner's Milestone B decisions and the approved design, so each implementation PR (B1–B6) can be checked against it. This file changes no behaviour.

## 1. Decisions

| # | Decision | Status (2026-12-03) |
|---|---|---|
| DR-01 | Member and role management: custom invitation and role-change UI/API (option a) | SELECTED by owner |
| DR-02 | Export only (D8, admin/lead, CSV and JSON); D6 hard deletion deferred | SELECTED by owner |
| A1 | D5 retention: R3, time-boxed FYP policy (§2) | SELECTED by owner |
| A1a | D5 planned teardown date | **31 July 2027: provisional owner-approved planning date** (2026-12-03). It is a manual teardown, not an automatic purge, and needs the owner's explicit reconfirmation after final FYP evaluation and demonstration (§2) |
| A1b | Prune period for ended invitation rows | **30 days** after an invitation is accepted, revoked or expired (owner, 2026-12-03). Separate from the 7-day link expiry (A5) |
| A2 | Invitation mechanism: single-use link | APPROVED |
| A3 | Migration 0005 scope (§3.4) | APPROVED |
| A4 | An admin may invite another admin, with an explicit confirmation | APPROVED |
| A5 | Invitation expiry: default 7 days, admin may choose 1–14 | APPROVED |
| A6 | A user removed from every workspace sees a "no workspace" page and can still accept an invitation; no automatic personal workspace | APPROVED |
| A7 | Fragment link `/invite#<token>`; `/invite` becomes a public path | APPROVED |
| A8 | Export: transactions + latest primary assessment, 10,000-row cap, 5 exports per user per hour | APPROVED |
| A9 | CSV written as UTF-8 with a BOM | APPROVED |
| A10 | Keep local branch `feat/workspace-members` (no commits) for B1 | APPROVED |
| A11 / DR-11 | G9, G7, G6 notice and G5 check mandatory; G8 and G10 documented limitations | APPROVED |
| A12 | PR sequence B0–B6 (§6) | APPROVED |

No legal requirement is asserted anywhere in this plan.

## 2. D5 retention policy (R3)

1. LayerNet is an FYP prototype. Only synthetic or demonstration data may be entered; no real customer data. The docs say so, and B6 adds a short notice in the UI.
2. All workspace data, audit events included, is kept until the planned teardown date, **31 July 2027** (A1a, provisional). Teardown is a manual owner action, never an automatic purge. Conditions:
   - The database is not deleted until final FYP evaluation and demonstration are complete **and** the owner explicitly reconfirms the deletion.
   - Before teardown, all thesis, viva and acceptance evidence is preserved outside the database, for example with the export (§4) and the evidence pack.
   - Teardown covers Neon's own backups and restore history: the Neon Free restore window is not yet verified and must be checked, and data stays recoverable until that window has passed.
   - Clerk accounts (dev and any production instance) are cleaned up separately; deleting the database does not remove them.
   - If LayerNet is to stay online as a portfolio demonstration after the FYP, the R3 full-deletion policy must be reconsidered **before** D5 is finalised.
3. Audit events are never deleted separately from their workspace. Their `details` never contain record contents, tokens or free text.
4. An invitation link expires 7 days after creation (A5). A token is invalid immediately once it is accepted or revoked. The invitation row keeps only the metadata needed to explain it: workspace, role, token hash, creator, timestamps, and who used or revoked it. The row is pruned **30 days** after the invitation ended (A1b). Invitation audit events (`member.invited`, `member.invitation-revoked`, `member.granted`) are not pruned with the row; they follow the audit rule in item 3.
5. A membership ends on removal; the `member.revoked` audit event remains.
6. D6 hard deletion and G8 import rollback stay deferred. Before any real-data deployment, D5 must be reopened.

This policy needs no change to the append-only design (migrations 0001 and 0003): `audit_events` still rejects every delete, and facts, assessments and case events stay deletable only through the audited path that D6 will build.

## 3. Invitations and roles (DR-01)

### 3.1 Rules

| Topic | Rule |
|---|---|
| Who manages | Admin only (`workspace.manage-members`), checked on the server for every call |
| Token | 256-bit random, shown once; only its SHA-256 is stored; never logged, audited or echoed after creation |
| Single use | Accepting marks the row used atomically (`UPDATE … WHERE used_at IS NULL AND revoked_at IS NULL AND expires_at > now() RETURNING`) |
| Open-invite cap | 20 open invitations per workspace; creation rate-limited through the shared limiter |
| Already a member | Accept succeeds, changes no role, does not consume the invitation |
| Role change | Through `grantMembership`; `member.granted` with the previous role |
| Last admin | Workspace memberships locked `FOR UPDATE`; a change that leaves zero admins is refused (409). Applies to role change, removal and leaving |
| Removal and leaving | Membership row deleted, `member.revoked` written; past case events, assignments and audit rows stay ("former member") |
| Accepting | Needs authentication only, not a role in any workspace |

### 3.2 Workspace switcher (G9, prerequisite)

- `GET /api/workspaces` returns only the caller's own memberships.
- The client keeps the selected workspace in `sessionStorage` and sends `x-layernet-workspace` on every records call (`lib/records/serverRecords.ts`).
- After accepting an invitation, the client switches to that workspace.
- An unknown or removed workspace falls back to the default with a message.
- The selector appears only when the user has more than one workspace.

### 3.3 API

| Method + path | Permission |
|---|---|
| GET `/api/workspaces` | signed in |
| GET `/api/workspace/members` | admin |
| PATCH `/api/workspace/members/[userId]` | admin |
| DELETE `/api/workspace/members/[userId]` | admin, or the user themself (leave) |
| POST `/api/workspace/invitations` | admin |
| DELETE `/api/workspace/invitations/[id]` | admin |
| POST `/api/invitations/accept` | signed in; token in the body only |

Every write is origin-checked and rate-limited.

**Update 2026-12-13 (B3):** `GET /api/workspace/invitations` (admin) was added for the B4 members page. A user left with no workspace gets a new personal one on their next request, so accepting needs sign-in only.

### 3.4 Migration 0005

**Update 2026-12-13:** this migration is `db/migrations/0006_workspace_invitations.sql`; number 0005 went to the model assessments (PR #31). B2 implements it.

- New table `workspace_invitations` with columns `id`, `workspace_id`, `role`, `token_sha256` (unique), `created_by`, `created_at`, `expires_at`, `used_by`, `used_at`, `revoked_by` and `revoked_at`, plus consistency checks.
- Grants to `layernet_app` on the new table: SELECT, INSERT, UPDATE of the used/revoked columns, and DELETE for pruning.
- `GRANT DELETE ON memberships TO layernet_app`.
- The `audit_events.action` CHECK gains `member.invited` and `member.invitation-revoked`.
- `runtimeRole.test.ts` must cover the new table.
- The owner applies the migration to Neon after B2 merges.

### 3.5 Audit events

| Event | details |
|---|---|
| `member.invited` | `{role, invitationId, expiresAt}` |
| `member.invitation-revoked` | `{invitationId}` |
| `member.granted` | `{role, previousRole?, via, invitationId?}` |
| `member.revoked` | `{previousRole, via}` |

## 4. Export (D8)

- **Scope:** the current workspace's transactions with their latest primary assessment. Cases, comments, audit events, members and provenance user ids are excluded.
- **Roles:** lead and admin (`data.export`).
- **Fields:**
  - `transaction_id`, `source_transaction_id`, `event_time`
  - `amount` (a string at the stored scale), `currency`
  - `type`, `channel`, `location`
  - `account_ref` and `device_ref` (pseudonyms as stored)
  - `provenance_kind`, `ingested_at`
  - `assessor`, `assessor_version`, `score`, `decision`, `risk_level`, `score_semantics`, `assessed_at`
  - JSON only: `factors` and `limitations`
- **JSON shape:** `{meta, transactions}`, where `meta` notes that scores are uncalibrated and identifiers are pseudonyms.
- **Safety:**
  - Text cells starting with `=`, `+`, `-`, `@`, tab or CR get a leading `'`.
  - RFC 4180 quoting, UTF-8 with BOM.
  - Headers: `Content-Disposition: attachment`, `Cache-Control: no-store`, `nosniff`.
- **Audit:** one `data.exported` event with `{format, rowCount, truncated, from?, to?, sha256}`. No row contents.
- **Limits:**
  - 10,000 rows, with `truncated` set when the cap is reached.
  - 5 exports per user per hour.
  - POST with the origin check.
  - The response must stay under Vercel's 4.5 MB limit unless it is streamed; measure this at implementation.

## 5. Remaining gaps

| Gap | Milestone B |
|---|---|
| G9 workspace switcher | Mandatory (B1) |
| G7 "in this browser" / "Local vault" wording when signed in | Mandatory (B6) |
| G6 lists capped at 500 | Mandatory notice (B6); full pagination is a documented limitation |
| G5 benchmark in Production | Mandatory signed-in read-only check, recorded in `DEPLOYMENT.md` (B6) |
| G8 import-batch rollback | Limitation, deferred with D6 |
| G10 signed-in E2E in CI | Limitation until `main` is protected (DR-07) |

## 6. PR sequence

| PR | Content | Depends on | Acceptance |
|---|---|---|---|
| B0 | This plan, the decision register, D5/D6 status in the data contract | — | Docs agree with the owner's decisions |
| B1 | Workspace switcher | B0 | Switching works; every records call carries the header; isolation E2E passes |
| B2 | Migration 0005 + repository and access functions + database tests; no routes | B1 | Single use, expiry, revoke, concurrent accept, last-admin guard and grants tested |
| B3 | Member and invitation routes + route tests | B2 merged **and 0005 applied to Neon** | Permission matrix, cross-workspace 404s, no token in logs or responses |
| B4 | Members UI, `/invite` page, signed-in E2E | B3 | Invite, accept, role change, remove and leave pass end to end; axe clean |
| B5 | Export route and UI + tests | B0 | Role matrix, isolation, injection guard, cap, rate limit and audit pass |
| B6 | G7 wording, G6 notice, G5 check, demonstration-data notice (D5) | B0 | No browser-only wording in server mode; notice at 500; check recorded; data notice shown |

Each merge deploys Production and needs the owner's approval. The signed-in suite is run locally before B1 and B4 are merged.

**Update 2026-12-13 (branch `feat/fyp-completion`, not merged):**
- **B4:** members panel on Settings (`components/members/`), `/invite` page (`app/invite/page.tsx`, `components/members/InviteAcceptance.tsx`), client `lib/records/members.ts` calling only the B3 routes; `/invite` added to the proxy's public paths (A7; the accept API stays protected). The invitation link is shown once; admin invitations and role changes to admin need an explicit confirmation (A4); the token is removed from the address bar and kept in this tab's `sessionStorage` across sign-in. Signed-in E2E: `e2e/signed-in/09-members.signed-in.ts` (invite, accept, single use, role change, removal, leave, last admin, axe on both screens).
- **B4 finding from the signed-in run:** opening a second invitation link while `/invite` is already open changes only the URL fragment, which does not reload the page, so the page kept showing the first result. `InviteAcceptance` now listens for `hashchange` (unit test added). The signed-in run in this worktree uses the webpack dev server (`IS_WEBPACK_TEST=1`, since Turbopack cannot resolve `next` through the worktree's linked `node_modules`); its first-compile page reloads are kept out of the UI flow by requesting the member routes first (`warmMemberRoutes`, requests that change nothing).
- **B6:** `lib/records/recordsWording.ts` and `components/ListCapNotice.tsx`: signed-in pages no longer say "this browser" or "Local vault" (sidebar, dashboard, history, health, landing page); History and Analytics show a notice when the list stops at 500; the footer carries the D5 demonstration-data notice. **G5** (signed-in read-only benchmark check in Production): done by the owner on 2026-12-15, recorded in `docs/architecture/DEPLOYMENT.md`.

## 7. Working rules (owner, 2026-12-03)

- Before each implementation PR starts, its exact scope, dependencies and acceptance criteria are shown to the owner, and that PR is approved separately.
- Every PR must pass all CI checks and needs the owner's explicit merge approval. No decision in this plan is permission to merge, deploy or run a destructive operation.
- D6 hard deletion stays deferred. Export (B5) is kept separate from the invitation and role-management PRs (B1–B4).
- Public production stays NO-GO until the security and owner requirements in `docs/architecture/DEPLOYMENT.md` are met.
- Order of work: complete the existing engineering scope, verify the whole system, then final documentation and acceptance.

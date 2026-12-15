# Deployment: switching Vercel to the restricted database login

Status (2026-11-29): **applied to Production and verified.** Preview is unchanged. Public production stays NO-GO (see the last section).

## Applied 2026-11-29

1. PR #15 was merged (`b8bb2b8`), which auto-deployed it.
2. The three Production variables below were set.
3. Production was redeployed (`layernet-nvkr138ob`, aliased to `layernet.vercel.app`).

Verified after the switch:

- **Without a session:** pages load (200) and `/api/transactions` returns 401, including a cross-site POST.
- **Signed in:**
  - History lists the 3 earlier `VERIFY-*` records.
  - Analysing `VERIFY-PROD-2026-11-29-004` with an account ID and a device ID saved it with no "reference not stored" notice.
- **Neon, read-only:**
  - `account_ref` and `device_ref` are `hmac1:` values equal to the pseudonyms produced by the local key, so the key is the same.
  - 0 rows contain the raw IDs.
  - Provenance is `manual-entry` by the workspace admin.
  - One assessment was stored (score 46, Clear).
  - The live app's database session is `layernet_runtime`. The code also refuses the owner login on Vercel.
- **Readiness check on the pulled Production variables:** ready. Vercel Secrets cannot be read back by `vercel env pull` (it writes a placeholder), so the checker reports those two as set-but-unreadable. The live check above is the proof for them.

The test record `VERIFY-PROD-2026-11-29-004` is now permanent, like the other `VERIFY-*` records.

## What production is today

Checked read-only on 2026-11-29 (`vercel env ls`, `vercel inspect`, unauthenticated requests, and `scripts/check-deploy-env.mjs` on the pulled Production variables):

- **Deploys:** every merge to `main` deploys to Production automatically through the Git integration. The Phase 3 merge (`c94606e`) is live at `https://layernet.vercel.app`.
- **Who can reach it:**
  - The `layernet.vercel.app` alias is public: pages return 200, and an API call without a session returns 401.
  - Deployment-specific URLs redirect to Vercel sign-in.
- **Database:**
  - `DATABASE_URL` is managed by the Neon integration and uses the owner login (`neondb_owner`).
  - It points at the same Neon database as local development, which holds the verified workspace records.
  - Preview deployments use the same owner URL.
- **Variables:**
  - `LAYERNET_PSEUDONYM_KEY`: absent.
  - `LAYERNET_ALLOWED_HOSTS`: absent. The request-origin guard runs before sign-in and before any database access, so every browser API request is refused with 403. **In practice, the live site cannot read or write records.**
  - `GOOGLE_GENERATIVE_AI_API_KEY`: absent, so the assistant is off. A `GEMINI_API_KEY` exists, but the code does not read it.
- **Sign-in:** Clerk keys are for the **development** instance (`pk_test_`), the same one as local.

## Code change shipped with this runbook

`lib/server/db/neon.ts` → `resolveDatabaseUrl()`. Its behaviour depends on where it runs.

**On Vercel** (`VERCEL_ENV` is `production` or `preview`):
- Deployments read **only** `LAYERNET_DATABASE_URL`.
- There is no fallback to the integration's `DATABASE_URL`.
- A missing value, an unparseable value, or the owner login fails closed with `DatabaseUnavailableError` (503).
- The refusal message never includes connection details.

**Locally and in tests:** behaviour is unchanged. `LAYERNET_DATABASE_URL` is used if set, otherwise `DATABASE_URL`.

Why a separate variable: the Neon integration owns `DATABASE_URL` and may rewrite it. Overwriting it would be undone or would fight the integration, and a silent fallback to the owner is exactly the failure to prevent.

Merging this change triggers a Production deploy. It changes nothing for users, because API requests are already refused today. After the deploy, a deployment would also refuse the owner login even if the origin guard were opened.

## The switch (needs explicit approval, in this order)

### 0. Restrict sign-ups first (owner, Clerk dashboard)

Once the steps below are applied, anyone who can sign up at `layernet.vercel.app` gets their own admin workspace in the shared database.

Before step 2, set the Clerk development instance to restricted sign-ups (an allowlist or invitations only), or accept that risk in writing.

### 1. Check the plan against the real variables (read-only)

Pull Production into a file **outside the repository**, check it, then delete the file:

```powershell
vercel env pull "$env:TEMP\layernet.env.prod" --environment=production --yes
node scripts/check-deploy-env.mjs "$env:TEMP\layernet.env.prod" --compare .env.local
Remove-Item "$env:TEMP\layernet.env.prod"
```

Today this reports three BLOCK lines: `LAYERNET_DATABASE_URL`, `LAYERNET_PSEUDONYM_KEY` and `LAYERNET_ALLOWED_HOSTS`.

### 2. Set the three Production variables

Each value goes to Vercel on stdin as a Secret and is never printed.

```powershell
node scripts/vercel-env-from-local.mjs DATABASE_URL LAYERNET_DATABASE_URL production
node scripts/vercel-env-from-local.mjs LAYERNET_PSEUDONYM_KEY LAYERNET_PSEUDONYM_KEY production
vercel env add LAYERNET_ALLOWED_HOSTS --environment production --value layernet.vercel.app --no-sensitive --yes
```

- **`LAYERNET_DATABASE_URL`** is the local `DATABASE_URL`, which is the pooled `layernet_runtime` login.
- **`LAYERNET_PSEUDONYM_KEY`** must be **the same key as local**. Local and Production write to the same database, so a different key would give the same account two pseudonyms and break the behavioural baseline. Generating a new key here would be wrong.
- **`LAYERNET_ALLOWED_HOSTS`** lists only the canonical public host. The other aliases stay behind Vercel sign-in and are not added.

Preview is **not** changed: previews keep failing closed on the database. Opening previews too would need its own approval, and previews would then write to the same shared database.

### 3. Re-run step 1

Expect `Ready: nothing blocks` with three WARN lines:
- one for the Clerk development instance;
- two saying `LAYERNET_DATABASE_URL` and `LAYERNET_PSEUDONYM_KEY` are Secrets that a pull cannot read back.

Because of that, `--compare` and `--connect` cannot check those two from a pulled file. Step 5 verifies them on the live site.

Adding `--connect` also logs in as the runtime role and checks its privileges:
- it is a member of `layernet_app`;
- it is not elevated;
- it owns 0 tables;
- it has no DELETE on facts;
- it has INSERT on facts.

### 4. Redeploy Production

New variables apply only to new deployments.

```powershell
vercel redeploy https://layernet.vercel.app --environment production
```

### 5. Verify on the live site

1. Sign in at `https://layernet.vercel.app`.
2. Open History. The 3 verified records (`VERIFY-*-2026-11-29-00x`) should appear.
3. Analyze one new transaction with an `VERIFY-PROD-…` id and an account ID.
4. Confirm in Neon, read-only:
   - its `account_ref` starts with `hmac1:`;
   - its `provenance.enteredBy` is your user;
   - `current_user` for the app's sessions is `layernet_runtime`.
5. Check the function logs for `[layernet:db]` errors.

## Rollback

Either path is fine, and both fail closed rather than falling back to the owner login:

- **Remove the database access:**
  ```powershell
  vercel env rm LAYERNET_DATABASE_URL production --yes
  ```
  Then redeploy. Deployments return to "database unavailable" (503).
- **Instant rollback:**
  ```powershell
  vercel rollback
  ```
  This returns to the previous Production deployment, which also has no API access.

Records written while the switch is live stay in the database. Removing them is not part of a rollback; it needs the owner-defined deletion path (see DATABASE.md, Not done).

## Assistant in Production (applied 2026-11-29, owner-approved)

Phase 4 case assistance (D7) is on in Production. Both assistant routes (`/api/chat` and `/api/cases/{id}/assist`) use the key.

- **What was changed:** `GOOGLE_GENERATIVE_AI_API_KEY` was added to **Production only**, as a Secret, from `.env.local` with `scripts/vercel-env-from-local.mjs` (value never printed). Production was then rebuilt from the same commit with `vercel redeploy <current production URL> --target production`. Preview and Development have no key.
- **Unused variable:** an older `GEMINI_API_KEY` exists in Production and Preview. No code reads it; it was left untouched.
- **Limits (shared by both routes):** 20 requests per user and 100 per workspace per 10 minutes; 2 at once per user and 10 in total; 600 output tokens and a 25 s timeout per reply.
- **Verified live, signed in:** `/api/chat` reports `configured: true`. One case question on `VERIFY-CASE-2026-11-29-001`, sharing `VERIFY-PROD-2026-11-29-004`, got a reply. The case history gained one `ai_assist_used` event holding only provider, model and the shared record ID; the question text is not in the case data.
- **Billing:** the key must stay on Google's free tier (no billing on its Google project). The owner checks this in Google AI Studio; it cannot be seen from Vercel.
- **Turn it off:** `vercel rollback` to a deployment built without the key for an instant stop, or `vercel env rm GOOGLE_GENERATIVE_AI_API_KEY production --yes` and a redeploy. Either way both routes answer 503 ("Gemini API key is not configured.") and nothing is sent.

## G5: signed-in benchmark check in Production (2026-12-15, owner)

Milestone B requires a signed-in, read-only check of the Benchmark page in Production (G5, DR-11). The owner signed in at `https://layernet.vercel.app` on 2026-12-15, with Production on `3c6dce6` (PR #40), opened **Benchmark**, uploaded nothing and reported the page text.

- **Page opens signed in:** "ML Benchmark Replay", with the upload control ("ULB dataset CSV", no file chosen) and the limits "Maximum 5,000 rows / 2 MB"; required columns Time, Amount, V1–V28, optional Class.
- **Scope wording is correct:** "ULB benchmark inference — not live real-world transaction prediction"; models trained and evaluated on the public ULB/Worldline dataset; scores are uncalibrated ranking scores, not fraud probabilities; ordinary transactions are scored on the Analysis page by the account-history Transformer.
- **Footer notice (D5) shown:** demonstration system, synthetic or demonstration data only, model scores are not fraud probabilities, benchmark replay is dataset-scoped.
- **Read only:** no file was uploaded and nothing was written. The replay itself runs only on a local installation with the Python environment (Figure 4.13); Production does not run the Python replay.

Result: **G5 done.**

## Still blocking public production (not addressed by this switch)

- **Clerk production instance:** it needs a custom domain, which Clerk does not allow on `*.vercel.app`. A domain may cost money, so this is the owner's decision.
- **D5 retention:** OPEN.
- **Owner credentials in Production:** the integration's owner `DATABASE_URL` is still present in the Production environment. The code does not read it, but a code-execution bug could. Removing it from Production, or limiting which environments the integration writes to, is a later hardening step for the owner to decide.
- **Automatic deploys:** a merge to `main` deploys Production immediately. If merges should not go live automatically, that is a Vercel project setting for the owner to change.

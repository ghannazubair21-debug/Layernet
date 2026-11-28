# Authentication, authorization and shared limits

Status as of 2026-11-28 (branch `auth-workspaces`). This page describes what the
code does today and what has and has not been verified. It names environment
variables, never their values.

## 1. Authentication (Clerk)

| Mode | When | Behaviour |
|---|---|---|
| `clerk` | `CLERK_SECRET_KEY` and `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` both set | Sign-in required on every route except `/`, `/sign-in`, `/sign-up` |
| `unconfigured` | Either key missing | Fails closed: `503` on every non-public route. Never runs open |
| `test-bypass` | `NODE_ENV=development` **and** `LAYERNET_E2E_AUTH_BYPASS=1` **and** a loopback `Host` | Playwright only. A production build can never enter it (unit-tested) |

Mode selection: `lib/server/auth/mode.ts`.

Request flow:

1. **`proxy.ts`** (Next.js 16 Proxy) is an optimistic gate. Pages without a
   session redirect to `/sign-in?redirect_url=…`; `/api/*` without a session
   gets JSON `401 {"error":"Sign in required."}`.
2. **Every API handler checks again** through `authorizeRequest()`
   (`lib/server/auth/requestAccess.ts`). A mistake in the proxy cannot expose
   data by itself.

Identity is the verified Clerk session: issuer (`sessionClaims.iss`) plus
subject (`userId`). Nothing the browser sends, such as a typed `accountId`, is
ever used as identity.

### Clerk / Next.js compatibility shim

Clerk passes auth state to the app by turning "continue" into a rewrite to the
request's own absolute URL. Our `dev` and `start` scripts bind to `127.0.0.1`
(deliberately, to keep the server off the LAN). Next then hands the proxy
`localhost` URLs but compares rewrites against `127.0.0.1`. It treats the
rewrite as external and proxies the request to itself until a 30 s timeout,
returning a 500 on every public page.

`keepSelfRewriteInternal()` in `proxy.ts` turns a rewrite to *exactly* the
requested URL back into a plain continue. Clerk's request-header overrides are
kept. Any other rewrite is left untouched. Covered by
`lib/server/auth/__tests__/proxy.test.ts`.

### Content-Security-Policy

`lib/clerkCsp.ts` adds only what Clerk's hosted components need:

- the Frontend API origin, decoded from the publishable key;
- `challenges.cloudflare.com` (sign-up bot check);
- `*.protect.clerk.com` (Clerk bot protection);
- `img.clerk.com` (avatars);
- `worker-src 'self' blob:`.

It deliberately does **not** add Clerk's default `https:` script allowance.
Clerk telemetry is disabled (`NEXT_PUBLIC_CLERK_TELEMETRY_DISABLED` is set in
`next.config.ts`, and `telemetry={false}` on the provider).

## 2. Authorization (workspaces and roles)

`resolveAccess()` (`lib/server/auth/access.ts`) does the following:

1. **Find or create the user.** On first sign-in it creates the user, a
   personal workspace and an `admin` membership. This runs under a Postgres
   advisory lock, so simultaneous first requests cannot create two workspaces.
2. **Choose the workspace.** It uses the `x-layernet-workspace` header (a
   UUID) if sent, otherwise the user's oldest membership. A workspace the user
   is not a member of returns `404 Workspace not found.`, so it does not reveal
   that the workspace exists.
3. **Check the permission.** `requirePermission()` checks the role on the
   server and returns `403` if it is not allowed.

| Permission | viewer | analyst | lead | admin |
|---|---|---|---|---|
| `transaction.read` | ✓ | ✓ | ✓ | ✓ |
| `ai.assist` | | ✓ | ✓ | ✓ |
| `assessment.create` | | ✓ | ✓ | ✓ |
| `data.export` | | | ✓ | ✓ |
| `data.delete` | | | | ✓ |

| Route | Permission |
|---|---|
| `POST /api/chat` | `ai.assist` |
| `GET /api/chat` | `transaction.read` |
| `POST /api/benchmark` | `assessment.create` |
| `GET /api/benchmark` | `transaction.read` |

Error responses never include internals. A database outage returns `503`; an
unexpected error returns a generic `503` and logs only the error name.

## 3. Shared rate and concurrency limits

### Why Postgres and not Upstash Redis

The execution order asked for Upstash on the free plan. Provisioning through
Vercel Marketplace (`upstash/upstash-kv`) returned "Billing plan not found:
free"; only pay-as-you-go and fixed paid plans were offered. No paid plan was
chosen, because paid services need the owner's approval.

The limiter is therefore backed by the existing Neon database (migration
`0002_shared_rate_limits.sql`). It sits behind two functions, `consumeRateLimit`
and `acquireLease`, which a Redis backend could implement later without
changing the routes.

**Decision (owner, 2026-11-28): keep the Postgres-backed limiter.** Upstash
pay-as-you-go is not approved and is not provisioned. Revisit only if limiter
load on Neon becomes a measured problem; any paid plan needs a new owner
decision.

Cost note: limiter queries run on the same Neon free-plan database, so they
count towards its compute usage. Each protected request adds a few short
queries; watch usage in the Neon console.

### Behaviour

- **Rate limits.** A sliding-window approximation (current window plus the
  previous window weighted by overlap). The counter is updated in a single SQL
  statement, so concurrent requests cannot overshoot the limit. Expired rows
  are pruned opportunistically.
- **Concurrency.** Leases have an expiry, so a crashed holder frees its slot
  once the lease expires. Grants are serialised per resource with an advisory
  transaction lock. Release is idempotent.
- **Fail closed.** If the limiter cannot reach its database, the request is
  refused with `503` ("Request limits could not be checked…"). A store outage
  never silently removes protection.
- **Two layers.** The shared limits apply first, and then the existing
  process-local slot.

### Current values (engineering defaults, not measured capacity)

| Policy | Per user | Per workspace | Concurrent per user | Concurrent overall |
|---|---|---|---|---|
| Chat (Gemini) | 20 / 10 min | 100 / 10 min | 2 (lease 60 s) | 10 (lease 60 s) |
| Benchmark (ML replay) | 10 / hour | 30 / hour | 1 (lease 180 s) | 2 (lease 180 s) |

These values are not derived from any provider quota. Gemini and Upstash quota
figures were not available and none were invented. Adjust them in
`lib/server/limits/policies.ts` once real usage or quota data exists.

## 4. Verification record (2026-11-28)

| Check | Result |
|---|---|
| Unit and integration tests (Vitest, 28 files) | 249/249 pass, stable over repeated runs |
| Auth: bootstrap, idempotence, simultaneous first sign-in, 404 isolation, membership roles, data scoping, disabled user, role matrix | Pass (PGlite) |
| Route tests: 401 passthrough, required permission per route, 429 with `Retry-After`, lease released | Pass |
| Limiter on **live Neon**, separate pooled connections: 20 parallel requests, limit 5 | Exactly 5 allowed |
| Leases on **live Neon**: 12 parallel callers, limit 2 | Exactly 2 granted; slot reusable after release; check rows removed |
| `next build` with and without Clerk keys | Pass |
| Playwright E2E (bypass mode, 1 worker as in CI) | 11/11 pass |
| Local dev server in Clerk mode: `/`, `/sign-in`, `/sign-up` → 200; protected page → 307 to `/sign-in`; `/api/*` → 401 | Pass |
| Browser: Clerk sign-in and sign-up forms render; no enforced CSP violations on a fresh load | Pass |
| Interactive sign-in with a real account, then a call to a protected API | **Not yet verified.** Creating an account was not done without the owner |
| Migration 0002 on Neon | Applied (additive) |

Test caveat: the PGlite suites run on one in-process connection, so their
"simultaneous" tests show correctness under interleaving but not true
parallelism. True parallelism was checked on Neon (above).

## 5. Open items

- **Owner check:** sign up or sign in once locally and open `/analysis`; that
  first sign-in creates your user and personal workspace in Neon.
- **Production keys:** the configured keys are Clerk *development-instance*
  keys (`pk_test_` / `sk_test_`). A production instance and domain are needed
  before any public launch. Public production remains NO-GO.
- One Neon database currently serves Development, Preview and Production.
  These need to be separated before real data arrives.
- Least-privilege runtime database role (Phase 2).
- Clerk's sign-in card shows the Clerk application name
  (`clerk-apricot-desert`); the owner can rename it in the Clerk dashboard.

# Signed-in browser tests (local only)

```
npm run e2e:signed-in                 # everything
npm run e2e:signed-in -- 06-isolation # one file
npm run e2e:db-check                  # safety rules and the throwaway database
```

Needs Docker, Chromium for Playwright, and `.env.e2e.local` (git-ignored) with
`E2E_CLERK_PUBLISHABLE_KEY` and `E2E_CLERK_SECRET_KEY` from a Clerk app used for
nothing else. LayerNet's own Clerk app must never be used: Production shares it.

What a run does: checks the safety rules (`scripts/e2e/safety.mjs`), makes sure
five password-less test users exist in that Clerk app, starts an in-memory
Postgres bound to 127.0.0.1, applies the real migrations, and starts its own dev
server on port 3100 as the restricted database login. Every variable in the
app's env files is blanked for that server. Before any test, `global-setup.ts`
stops the run unless the server is using the test Clerk app, that database and
no Gemini key. Everything local is removed afterwards.

Not covered: real Gemini replies (faked or refused; nothing is sent to Google),
typing an email code or password into Clerk's form, the production build, and
Neon itself. Runs in CI are refused until that is approved.

To remove it all: delete the test Clerk app.

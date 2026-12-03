// @ts-check
/**
 * npm run e2e:signed-in [-- playwright args]
 *
 * Signed-in browser tests, local only: checks safety, makes sure the five test
 * users exist in the separate test Clerk app, starts a throwaway Postgres,
 * seeds one workspace, then runs Playwright against its own dev server.
 * Nothing here prints a key or connects to the app's real database.
 */
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { E2E_ENV_FILE, NEXT_ENV_FILES, clerkHost, isLoopbackTestDatabase, readEnvFile, safetyProblems, testServerEnv } from "./safety.mjs";
import { startTestDatabase, withClient } from "./test-database.mjs";
import { TEST_ROLES, ensureTestUsers, testName } from "./test-users.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const PORT = 3100;

const e2e = readEnvFile(join(root, E2E_ENV_FILE));
const app = NEXT_ENV_FILES.map((file) => readEnvFile(join(root, file)));
const problems = safetyProblems({ e2e, app, env: process.env });
if (problems.length) {
  console.error(`Signed-in tests refused to start:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}

const publishableKey = e2e.E2E_CLERK_PUBLISHABLE_KEY;
const secretKey = e2e.E2E_CLERK_SECRET_KEY;
const frontendHost = clerkHost(publishableKey);

await new Promise((resolve, reject) => {
  const probe = createServer();
  probe.once("error", () => reject(new Error(`Port ${PORT} is in use.`)));
  probe.listen(PORT, "127.0.0.1", () => probe.close(resolve));
});

const { ids, created } = await ensureTestUsers({ secretKey, frontendHost });
console.log(`Test users ready in the separate Clerk app (${created} created, ${TEST_ROLES.length - created} already there).`);

const database = await startTestDatabase();
const stateDir = mkdtempSync(join(tmpdir(), "layernet-e2e-"));
let exitCode = 1;
try {
  if (!isLoopbackTestDatabase(database.runtimeUrl)) throw new Error("Refusing: the test database is not local.");

  // Viewer, analyst, lead and admin share one workspace. The outsider is left
  // out on purpose, so the app's own first-sign-in path creates theirs.
  // The lead is also a viewer in a second workspace, joined later, so the
  // shared one stays their default and the workspace switcher has two entries.
  const workspaceId = randomUUID();
  const secondWorkspaceId = randomUUID();
  /** @type {Record<string, string>} */
  const userIds = {};
  await withClient(database.ownerUrl, async (client) => {
    await client.query("INSERT INTO workspaces (id, name) VALUES ($1, $2)", [workspaceId, "E2E shared workspace"]);
    for (const role of TEST_ROLES.filter((name) => name !== "outsider")) {
      userIds[role] = randomUUID();
      await client.query("INSERT INTO users (id, issuer, subject, display_name) VALUES ($1, $2, $3, $4)", [
        userIds[role], `https://${frontendHost}`, ids[role], testName(role),
      ]);
    }
    for (const [role, userId] of Object.entries(userIds)) {
      await client.query("INSERT INTO memberships (workspace_id, user_id, role, granted_by) VALUES ($1, $2, $3, $4)", [
        workspaceId, userId, role, userIds.admin,
      ]);
    }
    await client.query("INSERT INTO workspaces (id, name) VALUES ($1, $2)", [secondWorkspaceId, "E2E second workspace"]);
    await client.query(
      "INSERT INTO memberships (workspace_id, user_id, role, granted_by, granted_at) VALUES ($1, $2, 'viewer', $3, now() + interval '1 minute')",
      [secondWorkspaceId, userIds.lead, userIds.admin],
    );
  });
  console.log("Throwaway database ready and seeded.");

  const env = testServerEnv({
    base: process.env,
    app,
    test: {
      CLERK_SECRET_KEY: secretKey,
      NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: publishableKey,
      LAYERNET_DATABASE_URL: database.runtimeUrl,
      DATABASE_URL: database.runtimeUrl,
      LAYERNET_E2E_DB_PROXY: database.proxy,
      LAYERNET_PSEUDONYM_KEY: randomBytes(32).toString("hex"),
      LAYERNET_E2E_PORT: String(PORT),
      LAYERNET_E2E_WORKSPACE_ID: workspaceId,
      LAYERNET_E2E_SECOND_WORKSPACE_ID: secondWorkspaceId,
      LAYERNET_E2E_USER_IDS: JSON.stringify(userIds),
      LAYERNET_E2E_STATE_DIR: stateDir,
    },
  });
  const cli = join(root, "node_modules/@playwright/test/cli.js");
  exitCode = await new Promise((resolve) => {
    const child = spawn(process.execPath, [cli, "test", "--config", "playwright.signed-in.config.ts", ...process.argv.slice(2)], {
      cwd: root, env, stdio: "inherit",
    });
    child.on("error", () => resolve(1));
    child.on("exit", (code) => resolve(code ?? 1));
  });
} finally {
  await database.stop();
  rmSync(stateDir, { recursive: true, force: true });
  console.log("Throwaway database and saved sign-in state removed.");
}
process.exit(exitCode);

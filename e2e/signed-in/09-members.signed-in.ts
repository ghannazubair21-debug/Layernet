import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { api, expect, open, sharedWorkspaceId, test, userIdOf } from "./helpers";

/**
 * B4: members UI and the /invite page, end to end with real sessions. The
 * outsider joins the shared workspace through a link the admin creates in the
 * UI, gets a new role, is removed, joins again and leaves. Every check of the
 * outcome goes through the server's own APIs.
 */
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

async function seriousViolations(page: Page) {
  // A colour scheme change without a reload fades colours for 0.2 s; scan the settled page, not the fade.
  await page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const finite = document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity);
    await Promise.all(finite.map((a) => a.finished.catch(() => undefined)));
  });
  const result = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  return result.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .flatMap((v) => v.nodes.map((n) => `${v.impact} ${v.id} at ${n.target.join(" ")}`));
}

async function membersPanel(admin: Page) {
  await open(admin, "/settings");
  await expect(admin.getByRole("list", { name: "Workspace members" })).toBeVisible({ timeout: 30_000 });
}

/** Creates an invitation in the admin's UI and returns the link shown once. */
async function inviteThroughUi(admin: Page, role: "viewer" | "analyst"): Promise<string> {
  await membersPanel(admin);
  await admin.getByLabel("Role", { exact: true }).selectOption(role);
  await admin.getByRole("button", { name: "Create invitation link" }).click();
  const link = admin.getByLabel("Invitation link");
  await expect(link).toHaveValue(/\/invite#[A-Za-z0-9_-]{43}$/);
  return link.inputValue();
}

async function acceptThroughUi(page: Page, link: string) {
  await page.goto(link, { timeout: 90_000 });
  const accept = page.getByRole("button", { name: "Accept invitation" });
  try {
    await expect(accept).toBeVisible({ timeout: 60_000 });
  } catch (error) {
    // Say what the invitee sees instead (the page never shows the token).
    throw new Error(`No "Accept invitation" button. The page says: ${(await page.getByRole("main").innerText()).replace(/\s+/g, " ")}`, { cause: error });
  }
  await accept.click();
  await expect(page.getByText(/You joined the workspace as/)).toBeVisible({ timeout: 30_000 });
  expect(new URL(page.url()).hash).toBe("");
}

/**
 * The dev server compiles a route on its first request and may then force open
 * pages to reload, which would reset what the UI test just selected. Requesting
 * every route the UI flow uses beforehand keeps those reloads out of the test.
 * Each request below changes nothing: unknown ids and an unusable token all get 404.
 */
async function warmMemberRoutes(admin: Page, outsider: Page) {
  const unknown = "00000000-0000-4000-8000-000000000000";
  const calls: Array<[Page, Parameters<typeof api>[1], string, unknown, number]> = [
    [admin, "GET", "/api/workspace/members", undefined, 200],
    [admin, "GET", "/api/workspace/invitations", undefined, 200],
    [admin, "DELETE", `/api/workspace/invitations/${unknown}`, undefined, 404],
    [admin, "PATCH", `/api/workspace/members/${unknown}`, { role: "viewer" }, 404],
    [outsider, "POST", "/api/invitations/accept", { token: "A".repeat(43) }, 404],
  ];
  await open(admin, "/settings");
  await open(outsider, "/invite");
  for (const [page, method, path, body, status] of calls) {
    // A forced reload can destroy the page mid-request; the request itself changes nothing, so repeat it.
    await expect(async () => {
      await page.waitForLoadState("load");
      expect((await api(page, method, path, body)).status).toBe(status);
    }).toPass({ timeout: 90_000 });
  }
  // Start the real flow on freshly loaded pages, after any reload the compiles caused.
  await open(admin, "/settings");
  await open(outsider, "/");
}

async function outsiderWorkspaces(outsider: Page): Promise<string[]> {
  const result = await api(outsider, "GET", "/api/workspaces");
  expect(result.status).toBe(200);
  return (result.body.workspaces as Array<{ id: string }>).map((workspace) => workspace.id);
}

test("invite, accept, change role, remove and leave through the UI", async ({ as }) => {
  // Seven page loads and two invitations in one flow; the dev server compiles slowly on a laptop.
  test.slow();
  const admin = await as("admin");
  const outsider = await as("outsider");
  const shared = sharedWorkspaceId();
  const outsiderId = (await api(outsider, "GET", "/api/workspace")).body.me.userId as string;
  expect(await outsiderWorkspaces(outsider)).not.toContain(shared);
  await warmMemberRoutes(admin, outsider);

  try {
    // Invite and accept.
    const link = await inviteThroughUi(admin, "viewer");
    await acceptThroughUi(outsider, link);
    expect(await outsiderWorkspaces(outsider)).toContain(shared);
    expect((await api(outsider, "GET", "/api/workspace", undefined, { "x-layernet-workspace": shared })).body.me.role).toBe("viewer");

    // The link works once.
    await outsider.goto(link);
    await outsider.getByRole("button", { name: "Accept invitation" }).click();
    // A used link is unusable like any other: the same generic message, and nothing changes.
    await expect(outsider.getByRole("main").getByRole("alert")).toContainText("This invitation link is not valid");

    // Role change in the admin's UI.
    await membersPanel(admin);
    await expect(admin.getByRole("list", { name: "Invitations" }).getByText("Accepted").first()).toBeVisible();
    const name = (await api(admin, "GET", "/api/workspace/members")).body.members.find((m: { userId: string }) => m.userId === outsiderId).displayName as string;
    await admin.getByLabel(`Role for ${name}`).selectOption("analyst");
    const row = admin.getByRole("listitem").filter({ hasText: name });
    await row.getByRole("button", { name: "Change role" }).click();
    await admin.getByRole("button", { name: "Yes, change role" }).click();
    await expect(admin.getByText(`${name} is now Analyst.`)).toBeVisible();
    expect((await api(outsider, "GET", "/api/workspace", undefined, { "x-layernet-workspace": shared })).body.me.role).toBe("analyst");

    // Removal.
    await admin.getByRole("listitem").filter({ hasText: name }).getByRole("button", { name: "Remove" }).click();
    await admin.getByRole("button", { name: "Yes, remove" }).click();
    await expect(admin.getByText(`${name} was removed from the workspace.`)).toBeVisible();
    expect(await outsiderWorkspaces(outsider)).not.toContain(shared);

    // Join again, then leave from the outsider's own settings page.
    await acceptThroughUi(outsider, await inviteThroughUi(admin, "viewer"));
    await open(outsider, "/settings");
    await outsider.getByRole("button", { name: "Leave workspace" }).click();
    await outsider.getByRole("button", { name: "Yes, leave" }).click();
    await outsider.waitForURL("**/dashboard", { timeout: 60_000 });
    expect(await outsiderWorkspaces(outsider)).not.toContain(shared);
  } finally {
    // Leave the shared workspace as the other specs expect it, even after a failure.
    if ((await outsiderWorkspaces(outsider)).includes(shared)) {
      await api(admin, "DELETE", `/api/workspace/members/${outsiderId}`);
    }
  }
});

test("the only admin cannot leave or demote themself", async ({ as }) => {
  const admin = await as("admin");
  await membersPanel(admin);
  await expect(admin.getByText("You are the only admin. Make another member an admin before you leave.")).toBeVisible();
  const leave = await api(admin, "DELETE", `/api/workspace/members/${userIdOf("admin")}`);
  expect(leave.status).toBe(409);
});

test("members panel and /invite: no serious accessibility problems, light and dark", async ({ as, signedOut }) => {
  const admin = await as("admin");
  const anonymous = await signedOut();
  for (const scheme of ["light", "dark"] as const) {
    await admin.emulateMedia({ colorScheme: scheme });
    await membersPanel(admin);
    await admin.getByRole("button", { name: "Create invitation link" }).click();
    await expect(admin.getByLabel("Invitation link")).toBeVisible();
    expect.soft(await seriousViolations(admin), `settings members ${scheme}`).toEqual([]);

    await anonymous.emulateMedia({ colorScheme: scheme });
    await anonymous.goto("/invite#AbcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123456", { timeout: 90_000 });
    await expect(anonymous.getByRole("main").getByRole("link", { name: "Sign in" })).toBeVisible({ timeout: 30_000 });
    expect.soft(await seriousViolations(anonymous), `invite signed out ${scheme}`).toEqual([]);
  }
  // Revoke what this test created so the open-invitation cap is never reached.
  const open_ = (await api(admin, "GET", "/api/workspace/invitations")).body.invitations.filter((i: { status: string }) => i.status === "open");
  for (const invitation of open_) await api(admin, "DELETE", `/api/workspace/invitations/${invitation.id}`);
});

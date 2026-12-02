import type { Page } from "@playwright/test";
import { api, expect, open, openCase, saveTransaction, test, unique } from "./helpers";

const NO_KEY = "Gemini API key is not configured.";
const question = (text: string) => ({ messages: [{ id: "m1", role: "user", parts: [{ type: "text", text }] }] });

/** Every real assistant call first proves that no key is loaded, so nothing can reach Google. */
async function assertNoKey(page: Page) {
  expect((await api(page, "GET", "/api/chat")).body).toEqual({ configured: false });
}

const sse = (events: unknown[]) => [...events.map((event) => `data: ${JSON.stringify(event)}\n\n`), "data: [DONE]\n\n"].join("");
const reply = (text: string) => sse([
  { type: "start", messageId: "a1" },
  { type: "text-start", id: "t1" },
  { type: "text-delta", id: "t1", delta: text },
  { type: "text-end", id: "t1" },
  { type: "finish", finishReason: "stop", messageMetadata: { finishReason: "stop" } },
]);
const streamHeaders = { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" };

async function caseWithTwo(page: Page) {
  const shared = await saveTransaction(page);
  const kept = await saveTransaction(page);
  const caseId = await openCase(page, unique("Assist"), [shared.recordId, kept.recordId]);
  return { shared, kept, caseId };
}

test("without a key the assistant refuses cleanly and records nothing", async ({ as }) => {
  const page = await as("analyst");
  await assertNoKey(page);
  const chat = await api(page, "POST", "/api/chat", question("hello"));
  expect(chat).toEqual({ status: 503, body: { error: NO_KEY } });

  const { shared, caseId } = await caseWithTwo(page);
  const assist = await api(page, "POST", `/api/cases/${caseId}/assist`, { ...question("hello"), transactionIds: [shared.recordId] });
  expect(assist).toEqual({ status: 503, body: { error: NO_KEY } });

  await open(page, `/cases/${caseId}`);
  const group = page.getByRole("group", { name: /Share with the assistant/ });
  await group.getByRole("checkbox", { name: new RegExp(shared.id) }).check();
  await page.getByLabel("Question").fill("What should I verify?");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: NO_KEY })).toBeVisible();
  const events = (await api(page, "GET", `/api/cases/${caseId}`)).body.events as Array<{ type: string }>;
  expect(events.map((event) => event.type)).toEqual(["case_opened", "transaction_linked", "transaction_linked"]);

  await open(page, "/settings");
  await expect(page.getByText(/Gemini/).filter({ hasText: "not configured" }).first()).toBeVisible();
});

test("a viewer cannot use the assistant at all", async ({ as }) => {
  const lead = await as("lead");
  const { shared, caseId } = await caseWithTwo(lead);
  const page = await as("viewer");
  await assertNoKey(page);
  expect((await api(page, "POST", "/api/chat", question("hello"))).status).toBe(403);
  expect((await api(page, "POST", `/api/cases/${caseId}/assist`, { ...question("hello"), transactionIds: [shared.recordId] })).status).toBe(403);
});

test("nothing is sent until something is ticked, and only what is ticked is sent (faked reply)", async ({ as }) => {
  const page = await as("analyst");
  const { shared, kept, caseId } = await caseWithTwo(page);
  const bodies: Array<Record<string, unknown>> = [];
  await page.route("**/api/cases/*/assist", async (route) => {
    bodies.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, headers: streamHeaders, body: reply("Check <b>the device</b> first.") });
  });
  await open(page, `/cases/${caseId}`);
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(page.getByText("Write a question for the assistant.")).toBeVisible();
  await expect(page.getByText("Choose at least one transaction to share.")).toBeVisible();
  expect(bodies).toEqual([]);

  const group = page.getByRole("group", { name: /Share with the assistant/ });
  await group.getByRole("checkbox", { name: new RegExp(shared.id) }).check();
  await page.getByLabel("Question").fill("What should I verify?");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  const log = page.getByRole("log", { name: "Conversation with the case assistant" });
  // Shown as text and labelled as a suggestion.
  await expect(log).toContainText("Check <b>the device</b> first.");
  await expect(log).toContainText("AI assistant · suggestion, not evidence");
  expect(bodies).toHaveLength(1);
  expect(bodies[0].transactionIds).toEqual([shared.recordId]);
  expect(JSON.stringify(bodies[0])).not.toContain(kept.recordId);

  // The conversation is not kept.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByText("Check <b>the device</b> first.")).toHaveCount(0);
});

test("a provider failure is explained and can be retried (faked)", async ({ as }) => {
  const page = await as("analyst");
  const { shared, caseId } = await caseWithTwo(page);
  let calls = 0;
  await page.route("**/api/cases/*/assist", async (route) => {
    calls += 1;
    if (calls === 1) await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Chat service is busy. Retry shortly." }) });
    else await route.fulfill({ status: 200, headers: streamHeaders, body: reply("Second time lucky.") });
  });
  await open(page, `/cases/${caseId}`);
  await page.getByRole("group", { name: /Share with the assistant/ }).getByRole("checkbox", { name: new RegExp(shared.id) }).check();
  await page.getByLabel("Question").fill("Try this");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Chat service is busy. Retry shortly." })).toBeVisible();
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByRole("log")).toContainText("Second time lucky.");
});

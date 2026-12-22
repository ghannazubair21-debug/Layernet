import { api, expect, open, test, unique } from "./helpers";

const HEADER = "transaction_id,account_id,date_time,amount,currency,type,channel";
const csvFile = (lines: string[]) => ({ name: "bank.csv", mimeType: "text/csv", buffer: Buffer.from([HEADER, ...lines].join("\n")) });

test("an analyst uploads a file; the workspace stores model scores, reasons and one audit entry", async ({ as }) => {
  const page = await as("analyst");
  const [first, second, rupees] = [unique("UP"), unique("UP"), unique("UP")];
  const account = unique("ACC");
  await open(page, "/upload");
  await page.getByLabel("CSV file").setInputFiles(csvFile([
    `${second},${account},2026-01-16T10:00:00Z,900,USD,Purchase,Web`,
    `${first},${account},2026-01-15T10:00:00Z,20,USD,Purchase,POS`,
    `${rupees},${account},2026-01-17T10:00:00Z,5000,PKR,Purchase,Web`,
  ]));
  await page.getByRole("button", { name: "Save and check 3 rows" }).click();
  const rows = page.getByRole("list", { name: "Uploaded rows" }).getByRole("listitem");
  await expect(rows).toHaveCount(3, { timeout: 60_000 });
  await expect(rows.filter({ hasText: rupees })).toContainText("PKR is not converted");

  const { body } = await api(page, "GET", "/api/transactions?limit=500");
  const stored = (id: string) => body.items.find((item: { fact: { sourceTransactionId: string } }) => item.fact.sourceTransactionId === id);
  expect(stored(first).fact.provenance.kind).toBe("csv-upload");
  expect(stored(first).fact.accountRef).toMatch(/^hmac1:/);
  expect(stored(rupees).latestPrimaryAssessment).toBeNull();
  for (const id of [first, second]) {
    const { latestPrimaryAssessment: assessment } = stored(id);
    expect(assessment.assessor.kind).toBe("model");
    await expect(rows.filter({ hasText: id })).toContainText(assessment.decision);
  }
  // The file listed the newer row first; it still had the older one as history.
  expect(stored(second).latestPrimaryAssessment.explanation.history.map((h: { sourceTransactionId: string }) => h.sourceTransactionId)).toEqual([first]);
});

test("a viewer cannot upload, on the page or through the API", async ({ as }) => {
  const page = await as("viewer");
  await open(page, "/upload");
  await expect(page.getByText(/Your role can view transactions but not add them/)).toBeVisible();
  await expect(page.getByLabel("CSV file")).toHaveCount(0);
  const refused = await api(page, "POST", "/api/transactions/upload", { records: [{}] });
  expect(refused.status).toBe(403);
});

test("a flagged transaction waits in the queue until an analyst opens a case for it", async ({ as }) => {
  test.setTimeout(180_000);
  const page = await as("analyst");
  // Steady small purchases, then sudden large ones at night: the deployed model flags some of these.
  const account = unique("ACC");
  const steady = Array.from({ length: 12 }, (_, i) => ({
    sourceTransactionId: unique("ST"), accountRef: account, eventTime: `2026-02-${String(i + 1).padStart(2, "0")}T12:00:00Z`, amount: 20 + i, currency: "USD", type: "Purchase", channel: "POS",
  }));
  const sudden = [980, 1040, 870, 1110].map((amount, i) => ({
    sourceTransactionId: unique("SU"), accountRef: account, eventTime: `2026-02-14T02:${10 + i * 7}:00Z`, amount, currency: "USD", type: "Purchase", channel: "Web",
  }));
  const uploaded = await api(page, "POST", "/api/transactions/upload", { records: [...steady, ...sudden] });
  expect(uploaded.status).toBe(201);
  const flagged = uploaded.body.results.find((r: { status: string; decision?: string }) => r.status === "scored" && r.decision !== "Clear");
  expect(flagged, "the deployed model flags at least one of these").toBeTruthy();
  const id: string = flagged.sourceTransactionId;

  await open(page, "/review-queue");
  const waiting = page.getByRole("list", { name: "Transactions waiting for review" }).getByRole("listitem").filter({ hasText: id });
  await expect(waiting).toContainText(flagged.decision);
  await page.getByRole("checkbox", { name: `Select ${id}` }).check();
  const title = unique("Queue case");
  await page.getByLabel("Case title").fill(title);
  await page.getByRole("button", { name: "Open case" }).click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(page.getByText(id).first()).toBeVisible();

  await open(page, "/review-queue");
  await expect(page.getByRole("heading", { name: /\d+ waiting/ })).toBeVisible();
  await expect(page.getByText(id)).toHaveCount(0);
});

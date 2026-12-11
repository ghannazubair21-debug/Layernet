import { randomUUID } from "node:crypto";
import { z } from "zod";
import { RiskAssessmentSchema, type TransactionFact } from "@/lib/domain/contracts";
import { toAssessmentView } from "@/lib/assessmentView";
import { countReasons, toModelEvent } from "@/lib/ml/eligibility";
import type { HistoryInput } from "@/lib/ml/explain";
import { authorizeRequest } from "@/lib/server/auth/requestAccess";
import { readBoundedJson } from "@/lib/server/readJsonBody";
import { checkRequestOrigin } from "@/lib/server/requestGuard";
import { buildModelAssessment } from "@/lib/server/ml/modelAssessment";
import { loadActiveModel } from "@/lib/server/ml/modelRegistry";

/**
 * Stateless model scoring for the dev-only browser-local mode (sign-in bypass
 * on loopback, where there is no database). It runs exactly the same model,
 * eligibility rules and explanation code as /api/transactions and stores
 * nothing. Signed-in sessions get 404: their records are scored on ingest.
 */
const Record = z.object({
  transactionId: z.string().trim().min(1).max(128),
  timestamp: z.iso.datetime({ offset: true }),
  amount: z.number().finite().nonnegative(),
  currency: z.string().regex(/^[A-Z]{3}$/).nullable().optional(),
  type: z.string().trim().min(1).max(40),
  channel: z.string().trim().max(40).nullable().optional(),
  accountId: z.string().trim().max(256).nullable().optional(),
});
const Body = z.object({ current: Record, history: z.array(Record).max(1000) }).strict();

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const guard = checkRequestOrigin(request);
  if (!guard.ok) return json({ error: guard.error }, guard.status);
  const authorized = await authorizeRequest(request, "assessment.create");
  if (!authorized.ok) return authorized.response;
  if (authorized.principal.access !== null) return json({ error: "Not found." }, 404);

  const body = await readBoundedJson(request, 256 * 1024);
  if (!body.ok) return json({ error: body.error }, body.status);
  const parsed = Body.safeParse(body.value);
  if (!parsed.success) return json({ error: "The request is not valid." }, 422);
  const { current, history } = parsed.data;

  const loaded = await loadActiveModel();
  if (!loaded.ok) return json({ assessment: null, unavailable: { modelVersion: null, reasons: [loaded.reason] } });
  const { model } = loaded;
  const asScorable = (item: z.infer<typeof Record>) => ({
    eventTime: new Date(item.timestamp).toISOString(), amount: item.amount, currency: item.currency ?? null, type: item.type, channel: item.channel || null,
  });
  const mapped = toModelEvent(asScorable(current), model.bundle.eligibility);
  const reasons = mapped.ok ? [] : [...mapped.reasons];
  const account = current.accountId?.trim() || null;
  if (model.bundle.eligibility.requires_account_reference && account === null) {
    reasons.push("The model scores a transaction against its account's earlier transactions, so it needs an account reference.");
  }
  if (!mapped.ok || reasons.length > 0) return json({ assessment: null, unavailable: { modelVersion: model.bundle.modelVersion, reasons } });

  const currentMs = Date.parse(mapped.event.time);
  const prior = history
    .filter((item) => item.accountId?.trim() === account && item.transactionId !== current.transactionId && Date.parse(item.timestamp) < currentMs)
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  const used: HistoryInput[] = [];
  const excluded: string[] = [];
  for (const item of prior) {
    const event = toModelEvent(asScorable(item), model.bundle.eligibility);
    if (event.ok) used.push({ ...event.event, sourceTransactionId: item.transactionId });
    else excluded.push(event.reasons.join(" "));
  }
  const fact = {
    id: randomUUID(), workspaceId: randomUUID(), sourceTransactionId: current.transactionId, eventTime: mapped.event.time,
  } as TransactionFact;
  const scored = buildModelAssessment(model, fact, mapped.event, used, { historyAvailable: prior.length, historyExcluded: countReasons(excluded) }, new Date());
  return json({ assessment: toAssessmentView(RiskAssessmentSchema.parse(scored.assessment)), unavailable: null });
}

// @vitest-environment node
/**
 * E4 (sparkov-fyp-evaluation-v1): scores Sparkov rows with the RETIRED LayerNet rules baseline.
 *
 * The rules code is not part of the application any more. `ml/src/layernet_ml/sparkov_fyp_evaluation.py`
 * writes it byte-exact from Git (blob ids checked) into the run's artifact folder and passes that folder
 * here; this file only imports it, feeds it rows and writes the scores. Nothing is restored to `lib/`.
 * Skipped unless LAYERNET_RULES_ROOT, LAYERNET_RULES_INPUT and LAYERNET_RULES_OUTPUT are set.
 */
import { createReadStream, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";

interface RulesInput {
  transactionId: string;
  amount: number;
  currency: string;
  type: string;
  channel?: string;
  timestamp: string;
}
type AnalyzeTransaction = (tx: RulesInput) => { riskScore: number; decision: string };

const root = process.env.LAYERNET_RULES_ROOT;
const input = process.env.LAYERNET_RULES_INPUT;
const output = process.env.LAYERNET_RULES_OUTPUT;

it.skipIf(!root || !input || !output)("scores every row with the recovered rules baseline", async () => {
  const recovered = (await import(pathToFileURL(path.join(root!, "lib", "fraudAnalysis.ts")).href)) as { analyzeTransaction: AnalyzeTransaction };
  const lines: string[] = ["row,score"];
  const reader = createInterface({ input: createReadStream(input!, "utf8"), crlfDelay: Infinity });
  let header = true;
  for await (const line of reader) {
    if (header) {
      expect(line).toBe("row,amount,channel,timestamp");
      header = false;
      continue;
    }
    if (!line) continue;
    const [row, amount, channel, timestamp] = line.split(",");
    const result = recovered.analyzeTransaction({
      transactionId: row,
      amount: Number(amount),
      currency: "USD",
      type: "Purchase",
      channel: channel === "" ? undefined : channel,
      timestamp,
    });
    expect(Number.isInteger(result.riskScore)).toBe(true);
    lines.push(`${row},${result.riskScore}`);
  }
  writeFileSync(output!, `${lines.join("\n")}\n`, "utf8");
  expect(lines.length).toBeGreaterThan(1);
});

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { PAYSIM_TRACK, ULB_TRACK } from "@/lib/research/evidence";

/**
 * Every research figure shown in the prototype must appear, exactly as
 * written, in the main project's verified reports. Skipped when this folder is
 * used outside the main repository (the reports are then not available).
 */
const reports = resolve(process.cwd(), "../ml/reports");
const findingsPath = resolve(reports, "research-findings-v1.md");
const seedsPath = resolve(reports, "paysim-transformer-seeds-v1.md");
const present = existsSync(findingsPath) && existsSync(seedsPath);

describe.skipIf(!present)("research evidence matches the recorded reports", () => {
  const findings = present ? readFileSync(findingsPath, "utf8") : "";
  const seeds = present ? readFileSync(seedsPath, "utf8") : "";

  it.each([...ULB_TRACK.test, ...PAYSIM_TRACK.test].map((row) => [row.model, row] as const))("%s test row", (_model, row) => {
    const line = findings
      .split("\n")
      .find((candidate) => candidate.includes("| Test |") && candidate.includes(String(row.averagePrecision)));
    expect(line, `no Test row with AP ${row.averagePrecision}`).toBeDefined();
    for (const value of [row.prAuc, row.rocAuc, row.precision, row.recall, row.f1]) expect(line).toContain(String(value));
    expect(line).toContain(row.confusion.join(" / "));
  });

  it("seed replication summary", () => {
    const s = PAYSIM_TRACK.seeds;
    expect(seeds).toContain(`${s.testApMean} ± ${s.testApSd}`);
    expect(seeds).toContain(`${s.testRocAucMean} ± ${s.testRocAucSd}`);
    expect(seeds).toContain(`**${s.differenceVsHistorySgdMean}**`);
    expect(seeds).toContain(`**${s.differenceInterval}**`);
    expect(seeds).toContain(`seeds ${s.seedLabels[0]}, ${s.seedLabels[1]} and ${s.seedLabels[2]}`);
  });
});

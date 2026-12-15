import { describe, expect, it } from "vitest";
import { effectInWords } from "@/components/AssessmentDetails";
import { formatScore } from "@/lib/assessmentView";

describe("plain-language score wording", () => {
  it("describes a contribution by direction and size, not as a raw log-odds number", () => {
    expect(effectInWords(10.012)).toBe("raised the risk a lot");
    expect(effectInWords(0.788)).toBe("raised the risk somewhat");
    expect(effectInWords(0.2)).toBe("raised the risk a little");
    expect(effectInWords(-0.875)).toBe("lowered the risk somewhat");
    expect(effectInWords(-2.5)).toBe("lowered the risk a lot");
    expect(effectInWords(0.01)).toBe("made almost no difference");
  });

  it("shows a model score that rounds to zero as '< 0.001', never as a bare 0.000", () => {
    const scale = { min: 0, max: 1 };
    expect(formatScore({ assessorKind: "model", score: 0.00001, scoreScale: scale })).toBe("< 0.001");
    expect(formatScore({ assessorKind: "model", score: 0.0005, scoreScale: scale })).toBe("0.001");
    expect(formatScore({ assessorKind: "model", score: 0.916, scoreScale: scale })).toBe("0.916");
    expect(formatScore({ assessorKind: "rules", score: 64, scoreScale: { min: 0, max: 100 } })).toBe("64 / 100");
  });
});

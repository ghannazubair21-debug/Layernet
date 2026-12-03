import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "@/lib/server/auth/password";
import { SignUpSchema } from "@/lib/validation/auth";
import { TransactionInputSchema } from "@/lib/validation/transaction";
import { safeNextPath } from "@/components/auth/AuthForm";

const valid = {
  sourceTransactionId: "TX-1",
  eventTime: "2026-01-01T10:00:00.000Z",
  amount: 100,
  currency: "PKR",
  type: "Purchase",
  channel: "Web",
  location: "Karachi",
};

describe("transaction input validation", () => {
  it("accepts a complete transaction", () => {
    expect(TransactionInputSchema.safeParse(valid).success).toBe(true);
  });

  it.each([
    ["missing amount", { amount: undefined }, "amount", "Amount is required."],
    ["negative amount", { amount: -5 }, "amount", undefined],
    ["five decimals", { amount: 1.00001 }, "amount", undefined],
    ["unknown type", { type: "Gift" }, "type", undefined],
    ["bad id characters", { sourceTransactionId: "TX 1" }, "sourceTransactionId", undefined],
    ["short location", { location: "K" }, "location", undefined],
    ["time without offset", { eventTime: "2026-01-01T10:00:00" }, "eventTime", undefined],
  ])("rejects %s", (_label, patch, path, message) => {
    const result = TransactionInputSchema.safeParse({ ...valid, ...patch });
    expect(result.success).toBe(false);
    const issue = result.error!.issues.find((candidate) => candidate.path[0] === path);
    expect(issue).toBeDefined();
    if (message) expect(issue!.message).toBe(message);
  });

  it("rejects unknown fields", () => {
    expect(TransactionInputSchema.safeParse({ ...valid, score: 0 }).success).toBe(false);
  });
});

describe("account validation and passwords", () => {
  it("requires a password with a letter and a number", () => {
    expect(SignUpSchema.safeParse({ displayName: "A", email: "a@b.test", password: "onlyletters" }).success).toBe(false);
    expect(SignUpSchema.safeParse({ displayName: "A", email: "a@b.test", password: "letters123x" }).success).toBe(true);
  });

  it("hashes with scrypt and verifies only the right password", async () => {
    const stored = await hashPassword("correct horse 1");
    expect(stored.startsWith("scrypt$")).toBe(true);
    expect(stored).not.toContain("correct horse");
    expect(await verifyPassword("correct horse 1", stored)).toBe(true);
    expect(await verifyPassword("wrong horse 1", stored)).toBe(false);
  });

  it("only allows same-site redirect targets", () => {
    expect(safeNextPath("/history")).toBe("/history");
    expect(safeNextPath("https://evil.test")).toBe("/dashboard");
    expect(safeNextPath("//evil.test")).toBe("/dashboard");
    expect(safeNextPath("/\\evil.test")).toBe("/dashboard");
    expect(safeNextPath(null)).toBe("/dashboard");
  });
});

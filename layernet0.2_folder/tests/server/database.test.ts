import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createInMemoryDatabase } from "@/lib/server/db/embedded";
import type { Database } from "@/lib/server/db/database";

let db: Database;
let close: () => Promise<void>;

beforeAll(async () => {
  ({ db, close } = await createInMemoryDatabase());
});
afterAll(async () => close());

describe("embedded PostgreSQL schema", () => {
  it("applies the migration and records its checksum", async () => {
    const { rows } = await db.query("SELECT id, checksum FROM schema_migrations");
    expect(rows.map((row) => row.id)).toEqual(["0001_fyp1_core"]);
    expect(String(rows[0].checksum)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("creates the least-privilege runtime role", async () => {
    const { rows } = await db.query("SELECT rolcanlogin FROM pg_roles WHERE rolname = 'layernet_fyp1_app'");
    expect(rows).toEqual([{ rolcanlogin: false }]);
  });

  it("creates every table the application uses", async () => {
    const { rows } = await db.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name",
    );
    expect(rows.map((row) => row.table_name)).toEqual([
      "risk_assessments", "schema_migrations", "sessions", "sign_in_throttle", "transaction_facts", "users",
    ]);
  });
});

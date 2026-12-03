import { databaseMode, getDatabase } from "@/lib/server/db";
import { jsonResponse } from "@/lib/server/http/responses";

/** Public liveness check: reports the database mode and whether it answers. Never reports configuration values. */
export async function GET() {
  const mode = databaseMode();
  try {
    const db = await getDatabase();
    const { rows } = await db.query("SELECT count(*)::int AS n FROM schema_migrations");
    return jsonResponse({ status: "ok", database: { mode, reachable: true, migrationsApplied: Number(rows[0]?.n ?? 0) } });
  } catch {
    return jsonResponse({ status: "degraded", database: { mode, reachable: false } }, 503);
  }
}

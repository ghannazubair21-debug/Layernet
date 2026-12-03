import { CSV_TEMPLATE, JSON_TEMPLATE } from "@/lib/ingestion/spec";
import { beginAuthenticated } from "@/lib/server/http/responses";

/** Empty upload templates (header-only CSV; empty JSON collection). */
export async function GET(request: Request) {
  const begun = await beginAuthenticated(request, { write: false });
  if (!begun.ok) return begun.response;
  const format = new URL(request.url).searchParams.get("format");
  if (format !== "csv" && format !== "json") return Response.json({ error: "format must be csv or json." }, { status: 400 });
  return new Response(format === "csv" ? CSV_TEMPLATE : JSON_TEMPLATE, {
    headers: {
      "Content-Type": format === "csv" ? "text/csv; charset=utf-8" : "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="layernet-transactions-template.${format}"`,
      "Cache-Control": "no-store",
    },
  });
}

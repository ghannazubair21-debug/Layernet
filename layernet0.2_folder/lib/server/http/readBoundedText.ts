/**
 * Reads a request body as UTF-8 text while enforcing a byte limit on the
 * actual stream (Content-Length is checked too, but never trusted alone) and a
 * time limit. Used for bulk uploads, which are larger than JSON API bodies.
 */
export type TextBodyResult =
  | { ok: true; text: string; contentType: string }
  | { ok: false; status: 400 | 408 | 413 | 415; error: string };

export async function readBoundedText(
  request: Request,
  options: { maxBytes: number; allowedTypes: readonly string[]; timeoutMs?: number },
): Promise<TextBodyResult> {
  const contentType = (request.headers.get("content-type") ?? "").split(";", 1)[0].trim().toLowerCase();
  if (!options.allowedTypes.includes(contentType)) {
    return { ok: false, status: 415, error: `Content-Type must be one of: ${options.allowedTypes.join(", ")}.` };
  }
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > options.maxBytes)) {
    return /^\d+$/.test(declared)
      ? { ok: false, status: 413, error: `The file is larger than ${(options.maxBytes / (1024 * 1024)).toFixed(0)} MB.` }
      : { ok: false, status: 400, error: "Content-Length is invalid." };
  }
  if (!request.body) return { ok: false, status: 400, error: "The request has no body." };

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), options.timeoutMs ?? 30_000);
  });
  try {
    while (true) {
      const next = await Promise.race([reader.read(), timeout]);
      if (next === "timeout") {
        void reader.cancel().catch(() => undefined);
        return { ok: false, status: 408, error: "The upload was not received in time." };
      }
      if (next.done) break;
      total += next.value.byteLength;
      if (total > options.maxBytes) {
        void reader.cancel().catch(() => undefined);
        return { ok: false, status: 413, error: `The file is larger than ${(options.maxBytes / (1024 * 1024)).toFixed(0)} MB.` };
      }
      chunks.push(next.value);
    }
  } finally {
    if (timer) clearTimeout(timer);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return { ok: true, text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), contentType };
  } catch {
    return { ok: false, status: 400, error: "The file is not valid UTF-8 text. Save it as UTF-8 and try again." };
  }
}

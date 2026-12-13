import { MAX_IMPORT_BYTES } from "./contract";
export class BodyError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function readImportBody(request: Request) {
  const length = request.headers.get("content-length");
  if (length && (!/^\d+$/.test(length) || Number(length) > MAX_IMPORT_BYTES))
    throw new BodyError("Import exceeds the 100 KB limit.", 413);
  if (!request.body) throw new BodyError("A request body is required.", 400);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > MAX_IMPORT_BYTES) {
        await reader.cancel();
        throw new BodyError("Import exceeds the 100 KB limit.", 413);
      }
      chunks.push(next.value);
    }
  } finally {
    reader.releaseLock();
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks));
  } catch {
    throw new BodyError("Use UTF-8 encoded text.", 400);
  }
  if (!text.trim()) throw new BodyError("A non-empty request body is required.", 400);
  return text;
}

import { mkdir, writeFile, readFile, readdir, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { instrumentEnvelopeSchema, MAX_IMPORT_BYTES, type InstrumentEnvelope } from "./contract";

async function bindQueue(root: string, connectionId: string) {
  if (!/^[a-zA-Z0-9._:-]{1,120}$/.test(connectionId))
    throw new Error("Set IRIS_CONNECTION_ID to the registered connection ID.");
  await mkdir(root, { recursive: true, mode: 0o700 });
  const binding = path.join(root, "connection.json");
  try {
    await writeFile(binding, JSON.stringify({ connectionId }), { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  if (JSON.parse(await readFile(binding, "utf8")).connectionId !== connectionId)
    throw new Error(
      "This queue belongs to another connection. Use its original connection configuration.",
    );
}

export async function enqueueResult(
  root: string,
  envelope: InstrumentEnvelope,
  connectionId: string,
) {
  await bindQueue(root, connectionId);
  const parsed = instrumentEnvelopeSchema.parse(envelope);
  const body = JSON.stringify(parsed);
  if (Buffer.byteLength(body) > MAX_IMPORT_BYTES) throw new Error("Result exceeds 100 KB.");
  await mkdir(path.join(root, "outbox"), { recursive: true, mode: 0o700 });
  const name = `${Date.now()}-${randomUUID()}.json`;
  // Atomic publication prevents a concurrent flush from reading a partially written result.
  const temporary = path.join(root, "outbox", name + ".tmp");
  await writeFile(temporary, body, { mode: 0o600, flag: "wx" });
  await rename(temporary, path.join(root, "outbox", name));
  return name;
}

export async function flushResults(
  root: string,
  endpoint: string,
  token: string,
  connectionId: string,
  transport: typeof fetch = fetch,
  retryDelay = 250,
) {
  await bindQueue(root, connectionId);
  const url = new URL(endpoint);
  if (
    url.protocol !== "https:" &&
    !(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
  )
    throw new Error("Connector requires HTTPS except on loopback.");
  if (!/^iris_ing_[a-f0-9]{64}$/.test(token))
    throw new Error("Set a valid IRIS_CONNECTOR_TOKEN in the environment.");
  const outbox = path.join(root, "outbox");
  await mkdir(outbox, { recursive: true, mode: 0o700 });
  let delivered = 0,
    rejected = 0;
  for (const name of (await readdir(outbox)).filter((n) => n.endsWith(".json")).sort()) {
    const body = await readFile(path.join(outbox, name), "utf8");
    // Never assign a new message ID or timestamp during retry.
    if (Buffer.byteLength(body) > MAX_IMPORT_BYTES)
      throw new Error("A queued result exceeds 100 KB; it remains on disk.");
    instrumentEnvelopeSchema.parse(JSON.parse(body));
    let complete = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      let response: Response | undefined;
      try {
        response = await transport(url.toString(), {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            "X-Iris-Connection-Id": connectionId,
          },
          body,
          signal: AbortSignal.timeout(10000),
          redirect: "error",
        });
      } catch {
        /* Leave the result queued if delivery cannot be confirmed. */
      }
      if (response && [200, 202].includes(response.status)) {
        let receipt: { importId?: string; status?: string } = {};
        try {
          receipt = await response.json();
        } catch {
          /* A successful HTTP status alone is not a confirmed receipt. */
        }
        if (
          receipt.importId &&
          ["PENDING", "ACCEPTED", "REJECTED"].includes(receipt.status || "")
        ) {
          await unlink(path.join(outbox, name));
          delivered++;
          complete = true;
          break;
        }
      }
      if (response && [409, 422].includes(response.status)) {
        await mkdir(path.join(root, "rejected"), { recursive: true, mode: 0o700 });
        await rename(path.join(outbox, name), path.join(root, "rejected", name));
        rejected++;
        complete = true;
        break;
      }
      if (response && [401, 403, 400, 413, 415].includes(response.status))
        throw new Error(
          `Connector configuration or credentials were rejected (${response.status}). Results remain queued.`,
        );
      if (attempt < 2)
        await new Promise((resolve) => setTimeout(resolve, retryDelay * 2 ** attempt));
    }
    if (!complete)
      throw new Error(
        "Delivery could not be confirmed after three attempts. Results remain queued; run --flush again after reconnecting.",
      );
  }
  return { delivered, rejected };
}

import { afterEach, describe, expect, it, vi } from "vitest";
import { readFile, mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { adapters, simulatedResult, stableJson } from "../src/lib/instruments/adapters";
import { instrumentEnvelopeSchema, MAX_IMPORT_BYTES } from "../src/lib/instruments/contract";
import { enqueueResult, flushResults } from "../src/lib/instruments/connector";
import { readImportBody } from "../src/lib/instruments/http";
const directories: string[] = [];
const token = "iris_ing_" + "a".repeat(64),
  connection = "synthetic-test-connection";
async function directory() {
  const value = await mkdtemp(path.join(os.tmpdir(), "iris-connector-test-"));
  directories.push(value);
  return value;
}
afterEach(async () => {
  for (const d of directories.splice(0)) await rm(d, { recursive: true, force: true });
});

describe("versioned instrument adapters", () => {
  it("parses the documented JSON and quoted CSV without rounding device precision", async () => {
    const json = adapters.JSON.parse(await readFile("public/examples/refraction.json", "utf8"));
    const csv = adapters.CSV.parse(await readFile("public/examples/refraction.csv", "utf8"));
    expect(json.refraction.eyes.OD?.sphere).toBe("-1.125");
    expect(csv.refraction.eyes.OD?.sphere).toBe("-1.125");
    expect(csv.refraction.measuredAt).toBe("2026-11-28T09:15:00-07:00");
    expect(csv.refraction.notes).toContain(",");
    expect(json.refraction.measuredAt).toBeNull();
    expect(json.refraction.sourceLocalTime).toContain("timezone not recorded");
  });
  it("supports one eye, plus cylinder, and independently specified prism directions", () => {
    const value = simulatedResult("one-eye");
    value.refraction.cylinderConvention = "PLUS";
    value.refraction.eyes = {
      OS: {
        sphere: "+1.00",
        cylinder: "+0.50",
        axis: 90,
        prismHorizontal: { value: "1.5", base: "IN" },
        prismVertical: { value: "0.5", base: "UP" },
      },
    };
    expect(instrumentEnvelopeSchema.parse(value).refraction.eyes.OD).toBeUndefined();
  });
  it("rejects missing axes and contradictory cylinder conventions without transposing", () => {
    const value = simulatedResult("bad-cylinder");
    value.refraction.eyes.OD!.cylinder = "+0.50";
    expect(instrumentEnvelopeSchema.safeParse(value).success).toBe(false);
    value.refraction.eyes.OD!.cylinder = "-0.50";
    delete value.refraction.eyes.OD!.axis;
    expect(instrumentEnvelopeSchema.safeParse(value).success).toBe(false);
  });
  it("requires explicit offsets or a null measurement time", () => {
    const value = simulatedResult("clock");
    value.refraction.measuredAt = "2026-11-28T09:15:00";
    expect(instrumentEnvelopeSchema.safeParse(value).success).toBe(false);
    value.refraction.measuredAt = null;
    value.refraction.sourceLocalTime = "2026-11-28 09:15";
    expect(instrumentEnvelopeSchema.parse(value).refraction.measuredAt).toBeNull();
    value.refraction.sourceTimeZone = "Invalid/Zone";
    expect(instrumentEnvelopeSchema.safeParse(value).success).toBe(false);
  });
  it("does not accept prescriptions, caller-supplied tenants, or unsupported schema versions", () => {
    const value = simulatedResult("authority");
    expect(instrumentEnvelopeSchema.safeParse({ ...value, practiceId: "other" }).success).toBe(
      false,
    );
    expect(instrumentEnvelopeSchema.safeParse({ ...value, schemaVersion: 99 }).success).toBe(false);
    expect(
      instrumentEnvelopeSchema.safeParse({
        ...value,
        refraction: { ...value.refraction, stage: "FINAL_PRESCRIPTION" },
      }).success,
    ).toBe(false);
  });
  it("rejects CSV files with duplicate eyes, mixed patients, or duplicate columns", async () => {
    const raw = await readFile("public/examples/refraction.csv", "utf8");
    expect(() => adapters.CSV.parse(raw.replace(",OS,", ",OD,"))).toThrow();
    const rows = raw.trim().split("\n");
    rows[2] = rows[2].replace("SYNTHETIC-001", "OTHER-PATIENT");
    expect(() => adapters.CSV.parse(rows.join("\n"))).toThrow();
    expect(() => adapters.CSV.parse(raw.replace("eye,sphere", "sphere,sphere"))).toThrow();
  });
  it("uses stable semantic JSON for key-order-independent duplicate checks", () => {
    expect(stableJson({ b: "2", a: { y: 1, x: 0 } })).toBe(
      stableJson({ a: { x: 0, y: 1 }, b: "2" }),
    );
  });
});

describe("bounded request bodies", () => {
  it("treats an empty body as a client error and preserves a UTF-8 BOM in source text", async () => {
    await expect(
      readImportBody(new Request("http://localhost", { method: "POST", body: " \n " })),
    ).rejects.toMatchObject({ status: 400 });
    const original = "\uFEFF" + JSON.stringify(simulatedResult("bom"));
    expect(
      await readImportBody(new Request("http://localhost", { method: "POST", body: original })),
    ).toBe(original);
    expect(adapters.JSON.parse(original).messageId).toBe("bom");
  });
  it("enforces actual bytes on chunked requests without content-length", async () => {
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(MAX_IMPORT_BYTES));
        controller.enqueue(new Uint8Array(1));
        controller.close();
      },
    });
    const request = new Request("http://localhost/api", {
      method: "POST",
      body,
      duplex: "half",
    } as RequestInit);
    await expect(readImportBody(request)).rejects.toMatchObject({ status: 413 });
  });
  it("rejects invalid UTF-8", async () => {
    await expect(
      readImportBody(
        new Request("http://localhost", { method: "POST", body: new Uint8Array([255, 254]) }),
      ),
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe("durable synthetic connector", () => {
  it("retains an offline result and replays the exact message on reconnection", async () => {
    const root = await directory(),
      result = simulatedResult("offline-message");
    await enqueueResult(root, result, connection);
    const sent: string[] = [];
    const offline = vi.fn(async (_url, options) => {
      sent.push(String(options?.body));
      throw new Error("Offline");
    }) as typeof fetch;
    await expect(
      flushResults(root, "http://127.0.0.1/api", token, connection, offline, 0),
    ).rejects.toThrow("remain queued");
    expect(sent).toHaveLength(3);
    expect(new Set(sent).size).toBe(1);
    expect(await readdir(path.join(root, "outbox"))).toHaveLength(1);
    const online = vi.fn(async (_url, options) => {
      expect(options?.body).toBe(sent[0]);
      expect(options?.redirect).toBe("error");
      expect((options?.headers as Record<string, string>)["X-Iris-Connection-Id"]).toBe(connection);
      return Response.json({ importId: "receipt-1", status: "PENDING" }, { status: 202 });
    }) as typeof fetch;
    expect(await flushResults(root, "http://127.0.0.1/api", token, connection, online, 0)).toEqual({
      delivered: 1,
      rejected: 0,
    });
    expect(await readdir(path.join(root, "outbox"))).toHaveLength(0);
  });
  it("does not discard a result for an unconfirmed 200 response", async () => {
    const root = await directory();
    await enqueueResult(root, simulatedResult("missing-receipt"), connection);
    await expect(
      flushResults(
        root,
        "http://localhost/api",
        token,
        connection,
        async () => new Response("ok"),
        0,
      ),
    ).rejects.toThrow("remain queued");
    expect(await readdir(path.join(root, "outbox"))).toHaveLength(1);
  });
  it("keeps rejected payloads for investigation instead of retrying forever", async () => {
    const root = await directory();
    await enqueueResult(root, simulatedResult("conflict"), connection);
    expect(
      await flushResults(
        root,
        "http://localhost/api",
        token,
        connection,
        async () => Response.json({ error: "Conflict" }, { status: 409 }),
        0,
      ),
    ).toEqual({ delivered: 0, rejected: 1 });
    expect(await readdir(path.join(root, "rejected"))).toHaveLength(1);
  });
  it("prevents cross-connection queue reuse and insecure remote transport", async () => {
    const root = await directory();
    await enqueueResult(root, simulatedResult("bound"), connection);
    await expect(
      flushResults(root, "http://localhost/api", token, "another-connection"),
    ).rejects.toThrow("another connection");
    await expect(
      flushResults(root, "http://remote.example/api", token, connection),
    ).rejects.toThrow("HTTPS");
    expect(await readdir(path.join(root, "outbox"))).toHaveLength(1);
  });
});

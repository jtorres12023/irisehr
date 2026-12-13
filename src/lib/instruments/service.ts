import { createHash, randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { audit, authorize, type Context } from "../auth";
import { db, inPractice } from "../db";
import { adapters, stableJson, type ImportFormat } from "./adapters";
import {
  MAX_IMPORT_BYTES,
  importWarnings,
  refractionSchema,
  instrumentEnvelopeSchema,
  type InstrumentEnvelope,
  type SourceSnapshot,
} from "./contract";

const json = (input: unknown) => JSON.parse(JSON.stringify(input)) as Prisma.InputJsonValue;
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
export class ImportConflict extends Error {}

export async function registerConnection(ctx: Context, input: unknown) {
  await authorize(ctx, "settings");
  const data = z
    .strictObject({
      name: z.string().trim().min(2).max(100),
      manufacturer: z.string().trim().max(100),
      model: z.string().trim().max(100),
      kind: z.enum(["GENERIC", "SIMULATOR"]),
    })
    .parse(input);
  return inPractice(ctx.practiceId, async (tx) => {
    const device = await tx.deviceConnection.create({
      data: { ...data, practiceId: ctx.practiceId },
    });
    await audit(tx, ctx, "CONNECTION_REGISTERED", "DeviceConnection", device.id);
    return device;
  });
}

export async function mintCredential(ctx: Context, connectionId: string) {
  await authorize(ctx, "settings");
  const token = "iris_ing_" + randomBytes(32).toString("hex");
  await inPractice(ctx.practiceId, async (tx) => {
    const device = await tx.deviceConnection.findFirst({
      where: { id: connectionId, practiceId: ctx.practiceId, active: true },
    });
    if (!device) throw new Error("Active connection not found.");
    await tx.connectorCredential.create({
      data: {
        practiceId: ctx.practiceId,
        connectionId,
        tokenHash: hash(token),
        expiresAt: new Date(Date.now() + 90 * 86400000),
      },
    });
    await audit(tx, ctx, "CONNECTOR_CREDENTIAL_CREATED", "DeviceConnection", connectionId);
  });
  return token;
}

export async function revokeCredential(ctx: Context, credentialId: string) {
  await authorize(ctx, "settings");
  return inPractice(ctx.practiceId, async (tx) => {
    const result = await tx.connectorCredential.updateMany({
      where: { id: credentialId, practiceId: ctx.practiceId },
      data: { active: false },
    });
    if (!result.count) throw new Error("Credential not found.");
    await audit(tx, ctx, "CONNECTOR_CREDENTIAL_REVOKED", "ConnectorCredential", credentialId);
  });
}

export async function disableConnection(ctx: Context, id: string) {
  await authorize(ctx, "settings");
  return inPractice(ctx.practiceId, async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${id + ":ingest"}))`;
    const result = await tx.deviceConnection.updateMany({
      where: { id, practiceId: ctx.practiceId },
      data: { active: false },
    });
    if (!result.count) throw new Error("Connection not found.");
    await tx.connectorCredential.updateMany({
      where: { connectionId: id, practiceId: ctx.practiceId },
      data: { active: false },
    });
    await audit(tx, ctx, "CONNECTION_DISABLED", "DeviceConnection", id);
  });
}

export async function connectorContext(authorization: string | null) {
  const token = authorization?.match(/^Bearer (iris_ing_[a-f0-9]{64})$/)?.[1];
  if (!token) return null;
  const credential = await db.connectorCredential.findUnique({ where: { tokenHash: hash(token) } });
  if (!credential || !credential.active || credential.expiresAt <= new Date()) return null;
  const practice = await db.practice.findUnique({ where: { id: credential.practiceId } });
  if (!practice) return null;
  const ctx: Context = {
    userId: `connector:${credential.id}`,
    name: "Instrument connector",
    email: "",
    practiceId: practice.id,
    practiceName: practice.name,
    address: practice.address,
    timezone: practice.timezone,
    roles: ["TECHNICIAN"],
  };
  return { ctx, connectionId: credential.connectionId, credentialId: credential.id };
}

export async function receiveImport(
  ctx: Context,
  connectionId: string,
  raw: string,
  format: ImportFormat,
  credentialId?: string,
) {
  await authorize(ctx, "chart");
  if (!raw.trim() || Buffer.byteLength(raw, "utf8") > MAX_IMPORT_BYTES)
    throw new Error("Import must contain data and be no larger than 100 KB.");
  const adapter = adapters[format];
  if (!adapter) throw new Error("Unsupported import format.");
  let normalized: InstrumentEnvelope | undefined;
  let errors: string[] = [];
  try {
    normalized = adapter.parse(raw);
  } catch (error) {
    errors =
      error instanceof z.ZodError
        ? error.issues.slice(0, 12).map((i) => `${i.path.join(".") || "payload"}: ${i.message}`)
        : [
            "Malformed or unsupported payload. Check the documented schema, CSV columns, row consistency, and laterality.",
          ];
  }
  const digest = hash(normalized ? stableJson(normalized) : raw);
  const messageId = normalized?.messageId ?? `invalid:${digest}`;
  return inPractice(ctx.practiceId, async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${connectionId + ":ingest"}))`;
    const device = await tx.deviceConnection.findFirst({
      where: { id: connectionId, practiceId: ctx.practiceId, active: true },
    });
    if (!device) throw new Error("Active connection not found.");
    // Recheck machine credentials at the write boundary, including queued/retried deliveries.
    if (
      credentialId &&
      !(await tx.connectorCredential.findFirst({
        where: {
          id: credentialId,
          practiceId: ctx.practiceId,
          connectionId,
          active: true,
          expiresAt: { gt: new Date() },
        },
      }))
    )
      throw new Error("Connector credential is no longer valid.");
    const existing = await tx.instrumentImport.findUnique({
      where: {
        practiceId_connectionId_sourceMessageId: {
          practiceId: ctx.practiceId,
          connectionId,
          sourceMessageId: messageId,
        },
      },
    });
    if (existing) {
      if (existing.digest !== digest)
        throw new ImportConflict(
          "This source message ID already exists with different content. Send a new message ID for a new result.",
        );
      await audit(tx, ctx, "INSTRUMENT_DELIVERY_DUPLICATE", "InstrumentImport", existing.id);
      return { batch: existing, duplicate: true };
    }
    const source: SourceSnapshot = {
      kind: "DEVICE",
      name: device.name,
      manufacturer: device.manufacturer,
      model: device.model,
      connectionId: device.id,
      adapter: adapter.id,
      messageId,
      receivedAt: new Date().toISOString(),
    };
    const batch = await tx.instrumentImport.create({
      data: {
        practiceId: ctx.practiceId,
        connectionId,
        sourceMessageId: messageId,
        digest,
        format,
        adapter: adapter.id,
        rawPayload: raw,
        normalized: normalized ? json(normalized) : Prisma.DbNull,
        sourceSnapshot: json(source),
        errors,
        warnings: normalized ? importWarnings(normalized) : [],
        status: normalized ? "PENDING" : "ERROR",
        receivedBy: ctx.userId,
      },
    });
    await tx.deviceConnection.update({
      where: { id: device.id },
      data: { lastReceivedAt: batch.receivedAt },
    });
    await audit(
      tx,
      ctx,
      normalized ? "INSTRUMENT_IMPORT_RECEIVED" : "INSTRUMENT_IMPORT_INVALID",
      "InstrumentImport",
      batch.id,
    );
    return { batch, duplicate: false };
  });
}

const reviewSchema = z.strictObject({
  patientId: z.string().min(1),
  encounterId: z.string().min(1),
  expectedVersion: z.number().int().positive(),
  identityConfirmed: z.literal(true, {
    error: "Confirm the source patient and encounter before accepting.",
  }),
  unknownTimeConfirmed: z.boolean(),
  note: z.string().trim().max(3000),
});
export async function acceptImport(ctx: Context, importId: string, input: unknown) {
  await authorize(ctx, "sign");
  const review = reviewSchema.parse(input);
  return inPractice(ctx.practiceId, async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${importId + ":review"}))`;
    const batch = await tx.instrumentImport.findFirst({
      where: { id: importId, practiceId: ctx.practiceId, status: "PENDING" },
    });
    if (!batch?.normalized)
      throw new Error(
        "Only a pending, valid import can be accepted. It may have already been reviewed.",
      );
    const envelope = instrumentEnvelopeSchema.parse(batch.normalized);
    if (!envelope.refraction.measuredAt && !review.unknownTimeConfirmed)
      throw new Error("Explicitly acknowledge the unknown measurement time.");
    // Updating the encounter first serializes acceptance against signing and autosaves.
    const updated = await tx.encounter.updateMany({
      where: {
        id: review.encounterId,
        practiceId: ctx.practiceId,
        patientId: review.patientId,
        providerId: ctx.userId,
        status: "DRAFT",
        version: review.expectedVersion,
      },
      data: { version: { increment: 1 } },
    });
    if (updated.count !== 1)
      throw new Error(
        "Choose a current draft encounter for this patient assigned to you. Reload if its version changed.",
      );
    const record = await tx.refractionRecord.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: review.patientId,
        encounterId: review.encounterId,
        importId,
        stage: envelope.refraction.stage,
        measurements: json(envelope.refraction),
        source: batch.sourceSnapshot as Prisma.InputJsonValue,
        measuredAt: envelope.refraction.measuredAt
          ? new Date(envelope.refraction.measuredAt)
          : null,
        reviewedBy: ctx.userId,
        reviewerName: ctx.name,
        reviewNote: review.note,
      },
    });
    await tx.instrumentImport.update({
      where: { id: batch.id },
      data: {
        status: "ACCEPTED",
        reviewedAt: new Date(),
        reviewedBy: ctx.userId,
        reviewerName: ctx.name,
        reviewNote: review.note,
      },
    });
    await audit(tx, ctx, "INSTRUMENT_IMPORT_ACCEPTED", "RefractionRecord", record.id, {
      importId,
      encounterId: review.encounterId,
      unknownTimeAcknowledged: !envelope.refraction.measuredAt,
    });
    return record;
  });
}

export async function rejectImport(ctx: Context, importId: string, note: string) {
  await authorize(ctx, "sign");
  z.string().trim().min(3, "Record a rejection reason.").max(3000).parse(note);
  return inPractice(ctx.practiceId, async (tx) => {
    const result = await tx.instrumentImport.updateMany({
      where: { id: importId, practiceId: ctx.practiceId, status: "PENDING" },
      data: {
        status: "REJECTED",
        reviewedAt: new Date(),
        reviewedBy: ctx.userId,
        reviewerName: ctx.name,
        reviewNote: note,
      },
    });
    if (result.count !== 1) throw new Error("Only pending imports can be rejected.");
    await audit(tx, ctx, "INSTRUMENT_IMPORT_REJECTED", "InstrumentImport", importId);
  });
}

export async function recordManualRefraction(
  ctx: Context,
  input: {
    patientId: string;
    encounterId: string;
    expectedVersion: number;
    refraction: unknown;
    unknownTimeConfirmed: boolean;
  },
) {
  await authorize(ctx, "sign");
  const refraction = refractionSchema.parse(input.refraction);
  z.number().int().positive().parse(input.expectedVersion);
  if (!refraction.measuredAt && !input.unknownTimeConfirmed)
    throw new Error("Explicitly acknowledge the unknown measurement time.");
  return inPractice(ctx.practiceId, async (tx) => {
    const changed = await tx.encounter.updateMany({
      where: {
        id: input.encounterId,
        practiceId: ctx.practiceId,
        patientId: input.patientId,
        providerId: ctx.userId,
        status: "DRAFT",
        version: input.expectedVersion,
      },
      data: { version: { increment: 1 } },
    });
    if (changed.count !== 1)
      throw new Error(
        "This encounter changed, was signed, or is assigned to another provider. Reload before recording readings.",
      );
    const record = await tx.refractionRecord.create({
      data: {
        practiceId: ctx.practiceId,
        patientId: input.patientId,
        encounterId: input.encounterId,
        stage: refraction.stage,
        measurements: json(refraction),
        source: { kind: "MANUAL", name: "Manual entry" },
        measuredAt: refraction.measuredAt ? new Date(refraction.measuredAt) : null,
        reviewedBy: ctx.userId,
        reviewerName: ctx.name,
      },
    });
    await audit(tx, ctx, "MANUAL_REFRACTION_RECORDED", "RefractionRecord", record.id, {
      encounterId: input.encounterId,
    });
    return record;
  });
}

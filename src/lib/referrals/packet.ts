import { createHash } from "node:crypto";
import { Prisma, type ClinicalReferral } from "@prisma/client";
import { zipSync, strToU8 } from "fflate";
import { audit, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { patientLock } from "../billing/service";
import { hash } from "../accounting/sources";
import { verifiedDocument } from "../documents";
import { textPdf } from "../pdf";
import { orderAccess, orderDocumentEvidence } from "../orders/service";
import type { OrderData } from "../orders/contract";
import type { ReferralData } from "./contract";
export const packetSelect = {
  id: true,
  practiceId: true,
  patientId: true,
  referralId: true,
  eventId: true,
  manifest: true,
  sourceBasis: true,
  sha256: true,
  createdAt: true,
} as const;
const digest = (b: Uint8Array) => createHash("sha256").update(b).digest("hex"),
  json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const maxBytes = 25 * 1024 * 1024;
function examMeta(e: {
  id: string;
  version: number;
  status: string;
  createdAt: Date;
  clinicalOn?: Date | null;
  demoImport?: unknown;
  signedAt: Date | null;
  signedBy: string | null;
  addenda: {
    id: string;
    practiceId: string;
    encounterId: string;
    authorId: string;
    authorName: string;
    text: string;
    createdAt: Date;
  }[];
}) {
  return {
    id: e.id,
    version: e.version,
    status: e.status,
    createdAt: e.createdAt.toISOString(),
    clinicalOn: e.clinicalOn?.toISOString() ?? null,
    demoImport: e.demoImport ?? null,
    signedAt: e.signedAt?.toISOString() ?? null,
    signedBy: e.signedBy,
    addenda: e.addenda.map((a) => ({ ...a, createdAt: a.createdAt.toISOString() })),
  };
}
async function sources(
  tx: Tx,
  ctx: Context,
  referral: ClinicalReferral,
  documentIds: string[],
  encounterIds: string[],
) {
  if (
    documentIds.length > 10 ||
    encounterIds.length > 5 ||
    new Set(documentIds).size !== documentIds.length ||
    new Set(encounterIds).size !== encounterIds.length
  )
    throw new Error("Choose at most 10 unique clinical documents and 5 unique signed exams.");
  if (documentIds.length)
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Document" WHERE "practiceId"=${ctx.practiceId} AND "patientId"=${referral.patientId} AND id IN (${Prisma.join(documentIds)}) FOR SHARE`,
    );
  const patient = await tx.patient.findFirstOrThrow({
      where: { practiceId: ctx.practiceId, id: referral.patientId },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        mrn: true,
        dateOfBirth: true,
        demographicsVersion: true,
      },
    }),
    order = await tx.clinicalOrder.findFirstOrThrow({
      where: { practiceId: ctx.practiceId, id: referral.orderId, patientId: referral.patientId },
    }),
    documents = await tx.document.findMany({
      where: {
        practiceId: ctx.practiceId,
        patientId: referral.patientId,
        id: { in: documentIds },
        category: "CLINICAL",
        status: "CLEAN",
      },
      orderBy: { id: "asc" },
    }),
    encounters = await tx.encounter.findMany({
      where: {
        practiceId: ctx.practiceId,
        patientId: referral.patientId,
        id: { in: encounterIds },
        status: "SIGNED",
      },
      orderBy: { id: "asc" },
      include: { addenda: { orderBy: { id: "asc" }, take: 101 } },
    });
  if (order.status === "CANCELLED")
    throw new Error("Cancelled referrals cannot distribute a packet.");
  if (
    documents.length !== documentIds.length ||
    encounters.length !== encounterIds.length ||
    encounters.some((e) => !e.signedPdf)
  )
    throw new Error(
      "Select only clean clinical documents and original signed exams belonging to this patient.",
    );
  if (encounters.some((e) => e.addenda.length > 100))
    throw new Error("A selected exam exceeds the complete 100-addendum packet limit.");
  const total =
    documents.reduce((n, d) => n + d.size, 0) +
    encounters.reduce(
      (n, e) =>
        n +
        e.signedPdf!.byteLength +
        e.addenda.reduce((m, a) => m + Buffer.byteLength(a.text, "utf8") + 1000, 0),
      0,
    );
  if (total > maxBytes)
    throw new Error("Selected packet sources exceed the 25 MB uncompressed limit.");
  const documentBytes = [];
  for (const d of documents) {
    await tx.$queryRaw`SELECT id FROM "Document" WHERE "practiceId"=${ctx.practiceId} AND id=${d.id} FOR SHARE`;
    documentBytes.push(await verifiedDocument(d));
  }
  const data = referral.data as ReferralData,
    orderData = order.data as OrderData,
    patientEvidence = { ...patient, dateOfBirth: patient.dateOfBirth.toISOString().slice(0, 10) },
    evidence = {
      referralId: referral.id,
      orderId: order.id,
      destination: data.destination,
      purpose: orderData.indication,
      requestedRecords: data.requestedRecords,
      patient: patientEvidence,
      documents: documents.map(orderDocumentEvidence),
      encounters: encounters.map(examMeta),
    };
  return { evidence, documents, documentBytes, encounters, orderData };
}
export async function packetBasis(
  tx: Tx,
  ctx: Context,
  referral: ClinicalReferral,
  manifest: Prisma.JsonValue,
) {
  const m = manifest as {
      documents: { id: string }[];
      encounters: { id: string; addenda?: unknown[] }[];
    },
    e = (
      await sources(
        tx,
        ctx,
        referral,
        m.documents.map((d) => d.id),
        m.encounters.map((n) => n.id),
      )
    ).evidence;
  // Retained packets prepared before addenda support remain valid only when no addenda exist.
  const encounters = e.encounters.map((ex) => {
    if (m.encounters.find((n) => n.id === ex.id)?.addenda !== undefined) return ex;
    if (ex.addenda.length) throw new Error("Selected exam addenda changed. Prepare a new packet.");
    const { addenda, ...legacy } = ex;
    return legacy;
  });
  return hash({ ...e, encounters });
}
export async function buildReferralPacket(
  tx: Tx,
  ctx: Context,
  referral: ClinicalReferral,
  eventId: string,
  documentIds: string[],
  encounterIds: string[],
) {
  const s = await sources(tx, ctx, referral, documentIds, encounterIds),
    e = s.evidence,
    cover = await textPdf(ctx.practiceName, ctx.address, [
      [
        "Manual referral packet",
        "SYNTHETIC DEVELOPMENT RECORD — NOT FOR PATIENT CARE. Preparation and download do not confirm dispatch, destination receipt or patient communication.",
      ],
      [
        "Patient",
        `${e.patient.firstName} ${e.patient.lastName} | DOB ${e.patient.dateOfBirth} | ${e.patient.mrn}`,
      ],
      [
        "Referral",
        `${referral.id} | Order ${e.orderId} | ${s.orderData.catalog.name} | ${s.orderData.eye} | ${s.orderData.priority}`,
      ],
      [
        "Destination",
        `${e.destination.name} | ${e.destination.specialty}\n${e.destination.address}\nPhone ${e.destination.phone || "not recorded"} | Fax ${e.destination.fax || "not recorded"}`,
      ],
      ["Requesting clinician", s.orderData.orderedBy.name],
      ["Referral purpose", e.purpose],
      [
        "Requested outside records",
        e.requestedRecords || "No additional records request specified",
      ],
      ["Order instructions", s.orderData.instructions || "None"],
      ["Catalog instructions at ordering", s.orderData.catalog.instructions || "None"],
      [
        "Attachments",
        `${s.documents.length} explicitly selected clinical documents; ${s.encounters.length} original signed exam PDFs with their retained addenda. No other chart or financial records are included.`,
      ],
      [
        "Manual handoff",
        "Verify the destination and selected contents before outside delivery. Record actual dispatch separately. A prepared packet does not claim external transmission or acceptance.",
      ],
    ]),
    files: Record<string, Uint8Array> = { "cover.pdf": cover };
  const docs = s.documents.map((d, i) => {
      const ext =
          d.mimeType === "application/pdf" ? "pdf" : d.mimeType === "image/png" ? "png" : "jpg",
        file = `documents/${d.id}.${ext}`;
      files[file] = s.documentBytes[i];
      return { ...orderDocumentEvidence(d), file };
    }),
    exams = await Promise.all(
      s.encounters.map(async (d) => {
        const file = `signed-exams/${d.id}.pdf`;
        files[file] = new Uint8Array(d.signedPdf!);
        let addendaFile = "",
          addendaPdfFile = "";
        if (d.addenda.length) {
          addendaFile = `signed-exams/${d.id}-addenda.json`;
          addendaPdfFile = `signed-exams/${d.id}-addenda.pdf`;
          files[addendaFile] = strToU8(JSON.stringify(examMeta(d).addenda, null, 2));
          files[addendaPdfFile] = await textPdf(
            ctx.practiceName,
            "Addenda accompany the preserved original signed exam",
            [
              ["Patient", `${e.patient.firstName} ${e.patient.lastName} | ${e.patient.mrn}`],
              ["Original exam", d.id],
              ...d.addenda.map((a): [string, string] => [
                `${a.authorName} | ${a.createdAt.toISOString()}`,
                a.text,
              ]),
            ],
          );
        }
        return {
          ...(addendaFile ? { addendaFile, addendaPdfFile } : {}),
          ...examMeta(d),
          sha256: digest(files[file]),
          file,
        };
      }),
    );
  const manifest = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    ...e,
    documents: docs,
    encounters: exams,
    policy:
      "Prepared manually; not transmitted. Attachments explicitly selected. Original signed PDFs preserved.",
  };
  files["manifest.json"] = strToU8(JSON.stringify(manifest, null, 2));
  if (Object.values(files).reduce((n, b) => n + b.byteLength, 0) > maxBytes)
    throw new Error("Packet exceeds the 25 MB uncompressed limit, including cover and manifest.");
  const bytes = zipSync(files, { level: 6 });
  return tx.clinicalReferralPacket.create({
    data: {
      practiceId: ctx.practiceId,
      patientId: referral.patientId,
      referralId: referral.id,
      eventId,
      manifest: json(manifest),
      sourceBasis: hash(e),
      bytes: new Uint8Array(bytes),
      sha256: digest(bytes),
    },
  });
}
export async function downloadReferralPacket(ctx: Context, referralId: string, packetId: string) {
  return inPractice(ctx.practiceId, async (tx) => {
    await orderAccess(tx, ctx);
    const r = await tx.clinicalReferral.findFirst({
      where: { practiceId: ctx.practiceId, id: referralId },
    });
    if (!r) throw new Error("Referral not found.");
    await patientLock(tx, ctx, r.patientId);
    const packet = await tx.clinicalReferralPacket.findFirst({
      where: { practiceId: ctx.practiceId, patientId: r.patientId, referralId, id: packetId },
    });
    if (!packet) throw new Error("Packet not found for this referral.");
    if (
      digest(packet.bytes) !== packet.sha256 ||
      (await packetBasis(tx, ctx, r, packet.manifest)) !== packet.sourceBasis
    )
      throw new Error(
        "Packet integrity or selected sources changed. Prepare a new packet before distribution.",
      );
    await audit(tx, ctx, "CLINICAL_REFERRAL_PACKET_DOWNLOADED", "Patient", r.patientId, {
      referralId,
      packetId,
      sha256: packet.sha256,
    });
    return packet.bytes;
  });
}

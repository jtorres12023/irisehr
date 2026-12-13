"use server";
import { randomUUID } from "node:crypto";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { context, authorize } from "@/lib/auth";
import { inPractice } from "@/lib/db";
import { errorMessage, type Result } from "@/lib/clinical";
import { MAX_IMPORT_BYTES } from "@/lib/instruments/contract";
import {
  simulatedResult,
  simulatedObjectiveResult,
  type ImportFormat,
} from "@/lib/instruments/adapters";
import * as instruments from "@/lib/instruments/service";

const value = (form: FormData, key: string) => String(form.get(key) ?? "");
async function checkOrigin() {
  if (!process.env.APP_ORIGIN || (await headers()).get("origin") !== process.env.APP_ORIGIN)
    throw new Error("Request origin could not be verified.");
}
export async function connectionAction(_: Result, form: FormData): Promise<Result> {
  const ctx = await context();
  try {
    await checkOrigin();
    await instruments.registerConnection(ctx, {
      name: value(form, "name"),
      manufacturer: value(form, "manufacturer"),
      model: value(form, "model"),
      kind: value(form, "kind"),
    });
    revalidatePath("/settings/integrations");
    revalidatePath("/imports");
    return { ok: true };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}
export type TokenResult = Result & { token?: string };
export async function credentialAction(_: TokenResult, form: FormData): Promise<TokenResult> {
  const ctx = await context();
  try {
    await checkOrigin();
    const token = await instruments.mintCredential(ctx, value(form, "connectionId"));
    revalidatePath("/settings/integrations");
    return { ok: true, token };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}
export async function revokeCredentialAction(_: Result, form: FormData): Promise<Result> {
  const ctx = await context();
  try {
    await checkOrigin();
    await instruments.revokeCredential(ctx, value(form, "credentialId"));
    revalidatePath("/settings/integrations");
    return { ok: true };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}
export async function disableConnectionAction(_: Result, form: FormData): Promise<Result> {
  const ctx = await context();
  try {
    await checkOrigin();
    await instruments.disableConnection(ctx, value(form, "connectionId"));
    revalidatePath("/settings/integrations");
    revalidatePath("/imports");
    return { ok: true };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}
export async function uploadInstrumentAction(_: Result, form: FormData): Promise<Result> {
  const ctx = await context();
  let id: string;
  try {
    await checkOrigin();
    await authorize(ctx, "chart");
    const file = form.get("file"),
      format = value(form, "format");
    if (!(file instanceof File) || !file.size || file.size > MAX_IMPORT_BYTES)
      throw new Error("Choose a UTF-8 JSON or CSV file up to 100 KB.");
    if (!["JSON", "CSV"].includes(format)) throw new Error("Choose JSON or CSV.");
    const raw = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      await file.arrayBuffer(),
    );
    id = (
      await instruments.receiveImport(ctx, value(form, "connectionId"), raw, format as ImportFormat)
    ).batch.id;
  } catch (error) {
    return { error: errorMessage(error) };
  }
  revalidatePath("/imports");
  redirect(`/imports/${id}`);
}
export async function simulateInstrumentAction(_: Result, form: FormData): Promise<Result> {
  const ctx = await context();
  let id: string;
  try {
    await checkOrigin();
    await authorize(ctx, "chart");
    const connectionId = value(form, "connectionId");
    const device = await inPractice(ctx.practiceId, (tx) =>
      tx.deviceConnection.findFirst({
        where: { id: connectionId, practiceId: ctx.practiceId, active: true, kind: "SIMULATOR" },
      }),
    );
    if (!device) throw new Error("Choose an active simulator connection.");
    const raw = JSON.stringify(
      (value(form, "simulationStage") === "OBJECTIVE" ? simulatedObjectiveResult : simulatedResult)(
        `sim-${randomUUID()}`,
        value(form, "sourcePatientId") || "UNMATCHED",
      ),
    );
    id = (await instruments.receiveImport(ctx, connectionId, raw, "JSON")).batch.id;
  } catch (error) {
    return { error: errorMessage(error) };
  }
  revalidatePath("/imports");
  redirect(`/imports/${id}`);
}
export async function acceptInstrumentAction(_: Result, form: FormData): Promise<Result> {
  const ctx = await context();
  let encounterId: string;
  try {
    await checkOrigin();
    const [id, version] = value(form, "encounter").split("|");
    const record = await instruments.acceptImport(ctx, value(form, "importId"), {
      patientId: value(form, "patientId"),
      encounterId: id,
      expectedVersion: Number(version),
      identityConfirmed: form.get("identityConfirmed") === "on",
      unknownTimeConfirmed: form.get("unknownTimeConfirmed") === "on",
      note: value(form, "note"),
    });
    encounterId = record.encounterId;
    revalidatePath(`/patients/${record.patientId}`);
  } catch (error) {
    return { error: errorMessage(error) };
  }
  revalidatePath("/imports");
  revalidatePath(`/encounters/${encounterId}`);
  redirect(`/encounters/${encounterId}/refractions`);
}
export async function rejectInstrumentAction(_: Result, form: FormData): Promise<Result> {
  const ctx = await context();
  try {
    await checkOrigin();
    const id = value(form, "importId");
    await instruments.rejectImport(ctx, id, value(form, "note"));
    revalidatePath("/imports");
    revalidatePath(`/imports/${id}`);
    return { ok: true };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}
export async function manualRefractionAction(_: Result, form: FormData): Promise<Result> {
  const ctx = await context();
  try {
    await checkOrigin();
    const eyes: Record<string, unknown> = {};
    for (const eye of ["OD", "OS"])
      if (form.get(`${eye}.include`) === "on") {
        const read = (key: string) => value(form, `${eye}.${key}`) || undefined;
        eyes[eye] = {
          sphere: read("sphere"),
          cylinder: read("cylinder"),
          axis: read("axis") ? Number(read("axis")) : undefined,
          add: read("add"),
          visualAcuity: read("vaValue")
            ? { notation: read("vaNotation"), value: read("vaValue") }
            : undefined,
          prismHorizontal: read("prismHorizontal")
            ? { value: read("prismHorizontal"), base: read("prismHorizontalBase") }
            : undefined,
          prismVertical: read("prismVertical")
            ? { value: read("prismVertical"), base: read("prismVerticalBase") }
            : undefined,
        };
      }
    const measured = value(form, "measuredAt");
    const record = await instruments.recordManualRefraction(ctx, {
      patientId: value(form, "patientId"),
      encounterId: value(form, "encounterId"),
      expectedVersion: Number(value(form, "expectedVersion")),
      unknownTimeConfirmed: form.get("unknownTimeConfirmed") === "on",
      refraction: {
        stage: value(form, "stage"),
        cylinderConvention: value(form, "cylinderConvention"),
        measuredAt: measured ? measured + ":00Z" : null,
        eyes,
        distancePdMm: value(form, "distancePdMm") || undefined,
        nearPdMm: value(form, "nearPdMm") || undefined,
        notes: value(form, "notes") || undefined,
      },
    });
    revalidatePath(`/encounters/${record.encounterId}`);
    revalidatePath(`/encounters/${record.encounterId}/refractions`);
    revalidatePath(`/patients/${record.patientId}`);
    return { ok: true };
  } catch (error) {
    return { error: errorMessage(error) };
  }
}

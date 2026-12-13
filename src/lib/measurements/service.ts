import { clinicalVisitAt } from "../demo/clinical-date";
import { Prisma } from "@prisma/client";
import { audit, type Context } from "../auth";
import { inPractice } from "../db";
import { problemAccess } from "../problems/service";
import { hash } from "../accounting/sources";
import { refractionViews } from "../instruments/contract";
import { measurementObservations, type MeasurementEncounter } from "./source";
import { measurementFilters, selectObservations, type MeasurementFilters } from "./contract";
export async function patientMeasurements(ctx: Context, patientId: string, download = false) {
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await problemAccess(tx, ctx);
      if (
        !(await tx.patient.findFirst({
          where: { practiceId: ctx.practiceId, id: patientId },
          select: { id: true },
        }))
      )
        throw new Error("Patient not found.");
      const encounters = await tx.encounter.findMany({
        where: { practiceId: ctx.practiceId, patientId },
        select: {
          id: true,
          status: true,
          version: true,
          createdAt: true,
          clinicalOn: true,
          signedAt: true,
          signedBy: true,
          providerId: true,
          findings: true,
          signedSnapshot: true,
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: 501,
      });
      if (encounters.length > 500)
        throw new Error(
          "Measurement history exceeds 500 encounters; no partial history was returned.",
        );
      const draftIds = encounters.filter((e) => e.status === "DRAFT").map((e) => e.id);
      const measurements = await tx.measurement.findMany({
        where: { practiceId: ctx.practiceId, encounterId: { in: draftIds } },
        orderBy: { id: "asc" },
        take: 10001,
      });
      if (measurements.length > 10000)
        throw new Error("Draft measurements exceed the source limit.");
      const refs = await tx.refractionRecord.findMany({
        where: { practiceId: ctx.practiceId, patientId, encounterId: { in: draftIds } },
        orderBy: [{ recordedAt: "asc" }, { id: "asc" }],
        take: 5001,
      });
      if (refs.length > 5000)
        throw new Error("Reviewed draft refractions exceed the source limit.");
      const users = await tx.user.findMany({
        where: {
          id: {
            in: [...encounters.map((e) => e.providerId), ...measurements.map((m) => m.authorId)],
          },
        },
        select: { id: true, name: true },
      });
      const dataset = measurementEvidence(
        patientId,
        ctx.timezone,
        encounters.map((e) => ({
          ...e,
          createdAt: e.createdAt.toISOString(),
          clinicalOn: e.clinicalOn?.toISOString() || null,
          signedAt: e.signedAt?.toISOString() || null,
          providerName: users.find((u) => u.id === e.providerId)?.name || "Not recorded",
          draftMeasurements: measurements
            .filter((m) => m.encounterId === e.id)
            .map((m) => ({ ...m, measuredAt: m.measuredAt.toISOString() })),
          draftRefractions: refractionViews(refs.filter((r) => r.encounterId === e.id)),
        })),
      );
      await audit(
        tx,
        ctx,
        download ? "MEASUREMENT_TRENDS_EXPORTED" : "MEASUREMENT_TRENDS_VIEWED",
        "Patient",
        patientId,
        { observations: dataset.observations.length },
      );
      return dataset;
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export function measurementEvidence(
  patientId: string,
  timezone: string,
  encounters: MeasurementEncounter[],
) {
  if (encounters.length > 500)
    throw new Error("Measurement history exceeds 500 encounters; no partial history was returned.");
  encounters = [...encounters].sort(
    (a, b) => clinicalVisitAt(a).localeCompare(clinicalVisitAt(b)) || a.id.localeCompare(b.id),
  );
  const data = measurementObservations(encounters),
    stable = {
      schemaVersion: 1,
      definitionVersion: 1,
      mode: "SYNTHETIC_SOURCE_OBSERVATIONS",
      patientId,
      timezone,
      encounters: encounters.map((e) => ({
        id: e.id,
        state: e.status,
        version: e.version,
        visitAt: clinicalVisitAt(e),
        signedAt: e.signedAt,
      })),
      ...data,
    };
  if (Buffer.byteLength(JSON.stringify(stable), "utf8") > 25 * 1024 * 1024)
    throw new Error("Measurement evidence exceeds the 25 MiB response limit.");
  return { ...stable, fingerprint: hash(stable), loadedAt: new Date().toISOString() };
}
export type MeasurementDataset = Awaited<ReturnType<typeof patientMeasurements>>;
const cell = (v: string | number | null) => {
  const s = v === null ? "" : String(v),
    safe = typeof v === "string" && /^[\s]*[=+\-@\t\r]/.test(s) ? "'" + s : s;
  return '"' + safe.replaceAll('"', '""') + '"';
};
export function measurementCsv(dataset: MeasurementDataset, input: unknown) {
  const f = measurementFilters.parse(input),
    rows = selectObservations(dataset.observations, f, dataset.timezone);
  const headers = [
    "dataset_version",
    "definition_version",
    "dataset_fingerprint",
    "patient_id",
    "metric",
    "eye",
    "stage",
    "state",
    "raw_value",
    "numeric_value",
    "unit",
    "availability",
    "comparable",
    "comparison_reason",
    "recorded_method",
    "cylinder_convention",
    "measured_at_utc",
    "reviewed_at_utc",
    "visit_at_utc",
    "signed_at_utc",
    "author_or_reviewer",
    "recorded_author_id",
    "source_section",
    "source_record_id",
    "source_name",
    "source_message_id",
    "source_local_time",
    "source_timezone",
    "encounter_id",
    "encounter_version",
    "comparison_group",
    "filter_time_basis",
  ];
  const values = rows.map((r) => [
    dataset.schemaVersion,
    dataset.definitionVersion,
    dataset.fingerprint,
    dataset.patientId,
    r.metric,
    r.eye,
    r.stage,
    r.state,
    r.rawValue,
    r.value,
    r.unit,
    r.availability,
    r.comparable ? "YES" : "NO",
    r.reason,
    r.method,
    r.convention,
    r.measuredAt,
    r.recordedAt,
    r.encounterAt,
    r.signedAt,
    r.author,
    r.authorId,
    r.sourceSection,
    r.sourceRecordId,
    r.sourceName,
    r.sourceMessageId,
    r.sourceLocalTime,
    r.sourceTimeZone,
    r.encounterId,
    r.encounterVersion,
    r.groupKey,
    f.timeBasis,
  ]);
  return [headers, ...values].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
export function measurementQuery(query: URLSearchParams): MeasurementFilters {
  const include = query.get("includeDrafts");
  if (include !== null && !["0", "1"].includes(include))
    throw new Error("Choose a valid draft visibility filter.");
  return measurementFilters.parse(
    Object.fromEntries([
      ...["metric", "eye", "stage", "method", "from", "through", "timeBasis"]
        .filter((k) => query.has(k))
        .map((k) => [k, query.get(k)]),
      ["includeDrafts", include === "1"],
    ]),
  );
}

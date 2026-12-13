import { clinicalVisitAt } from "../demo/clinical-date";
import { z } from "zod";
import { hash } from "../accounting/sources";
import { refractionSchema } from "../instruments/contract";
import { metricDefinitions, type Observation } from "./contract";
type JsonObject = Record<string, unknown>;
const obj = (v: unknown): JsonObject =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as JsonObject) : {};
const str = (v: unknown) => (typeof v === "string" ? v : "");
export function measurementInstant(value: unknown) {
  const d = z.iso.datetime({ offset: true }).safeParse(value);
  return d.success ? new Date(d.data).toISOString() : null;
}
export type MeasurementEncounter = {
  id: string;
  version: number;
  status: "SIGNED" | "DRAFT";
  createdAt: string;
  clinicalOn?: string | null;
  signedAt: string | null;
  signedBy: string | null;
  providerName: string;
  findings: unknown;
  signedSnapshot: unknown;
  draftMeasurements: unknown[];
  draftRefractions: unknown[];
};
export function measurementObservations(encounters: MeasurementEncounter[]) {
  const observations: Observation[] = [],
    issues: { encounterId: string; message: string }[] = [];
  function add(
    e: MeasurementEncounter,
    partial: Partial<Observation> &
      Pick<
        Observation,
        | "id"
        | "metric"
        | "eye"
        | "stage"
        | "sourceKind"
        | "sourceSection"
        | "rawValue"
        | "unit"
        | "method"
      >,
  ) {
    const raw = partial.rawValue,
      trimmed = raw.trim(),
      lower = trimmed.toLowerCase();
    let availability = "NUMERIC",
      value: number | null = null,
      reason = "";
    if (
      partial.availability === "SOURCE_UNAVAILABLE" ||
      partial.availability === "AMBIGUOUS_SOURCE"
    ) {
      availability = partial.availability;
      reason = partial.reason || "Source evidence is unavailable.";
    } else if (!trimmed) {
      availability = "MISSING";
      reason = "Not documented; no zero value is assumed.";
    } else if (["unknown", "not reviewed"].includes(lower)) {
      availability = "UNKNOWN";
      reason = "Recorded as unknown or unreviewed.";
    } else if (["not assessed", "not measured"].includes(lower)) {
      availability = "NOT_ASSESSED";
      reason = "Recorded as not assessed/measured.";
    } else if (
      ["vaDistance", "vaNear"].includes(partial.metric) ||
      (partial.metric === "refractionVA" && !["DECIMAL", "LOGMAR"].includes(partial.unit))
    ) {
      availability = "QUALITATIVE";
      reason = "Original acuity notation retained; no numeric conversion is performed.";
    } else if (
      !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(trimmed.replaceAll("−", "-")) ||
      !Number.isFinite(Number(trimmed.replaceAll("−", "-")))
    ) {
      availability = "INVALID";
      reason = "Value is not a plain finite number; original text is retained.";
    } else if (Math.abs(Number(trimmed.replaceAll("−", "-"))) > Number.MAX_SAFE_INTEGER) {
      availability = "INVALID";
      reason = "Numeric magnitude exceeds supported plotting precision; original text is retained.";
    } else value = Number(trimmed.replaceAll("−", "-"));
    const convention = partial.convention || "UNKNOWN",
      method = partial.method,
      measuredAt = partial.measuredAt || null;
    if (value !== null) {
      const expected = metricDefinitions[partial.metric].unit;
      if (partial.metric === "axis")
        reason =
          "Circular axis values are table-only; no linear difference or trend is calculated.";
      else if (partial.metric !== "refractionVA" && partial.unit !== expected)
        reason = "Recorded unit is missing or unsupported; no unit conversion is assumed.";
      else if (!method.trim() || method.trim().toLowerCase() === "unknown")
        reason = "Recorded measurement method is unknown.";
      else if (!measuredAt)
        reason = "Measurement time is unknown; visit/review time is not substituted.";
      else if (
        ["sphere", "cylinder"].includes(partial.metric) &&
        !["PLUS", "MINUS"].includes(convention)
      )
        reason = "Cylinder convention is unknown; no transposition is assumed.";
    }
    const methodKey = partial.methodKey || hash({ method }),
      state = e.status;
    const groupKey = hash({
      metric: partial.metric,
      eye: partial.eye,
      stage: partial.stage,
      unit: partial.unit,
      methodKey,
      convention: ["sphere", "cylinder", "axis"].includes(partial.metric) ? convention : "NA",
      state,
    });
    observations.push({
      encounterId: e.id,
      encounterVersion: e.version,
      encounterAt: clinicalVisitAt(e),
      signedAt: e.signedAt,
      state,
      sourceRecordId: "",
      sourceName: e.status === "SIGNED" ? "Signed encounter" : "Provisional draft",
      sourceMessageId: "",
      authorId: "",
      author: e.status === "SIGNED" ? e.signedBy || "Not recorded" : e.providerName,
      recordedAt: null,
      sourceTimeZone: "",
      sourceLocalTime: "",
      ...partial,
      measuredAt,
      convention,
      methodKey,
      availability,
      value,
      comparable: value !== null && !reason,
      reason,
      groupKey,
    });
  }
  for (const e of encounters) {
    const signed = obj(e.signedSnapshot),
      frozenEncounter = obj(signed.encounter),
      findings = obj(e.status === "SIGNED" ? frozenEncounter.findings : e.findings),
      hasSnapshot = e.status === "DRAFT" || !!Object.keys(signed).length;
    const rawRows = e.status === "SIGNED" ? signed.measurements : e.draftMeasurements,
      rows = Array.isArray(rawRows) ? rawRows.map(obj) : [];
    if (e.status === "SIGNED" && !hasSnapshot)
      issues.push({
        encounterId: e.id,
        message: "Signed snapshot unavailable; live encounter values were not substituted.",
      });
    if (rows.length > 1000) throw new Error("Encounter measurement evidence exceeds its limit.");
    for (const metric of [
      "iop",
      "sphere",
      "cylinder",
      "axis",
      "add",
      "kFlat",
      "kSteep",
      "vaDistance",
      "vaNear",
    ] as const)
      for (const eye of ["OD", "OS"] as const) {
        const matches = rows.filter((r) => r.key === metric && r.eye === eye),
          r = matches[0],
          fallback = str(findings[metric + eye]);
        add(e, {
          id: `${e.id}:EXAM:${metric}:${eye}`,
          metric,
          eye,
          stage: "EXAM",
          sourceKind: "EXAM",
          sourceSection:
            e.status === "SIGNED"
              ? "Measurements retained at signing"
              : "Current draft measurements",
          sourceRecordId: str(r?.id),
          rawValue:
            matches.length > 1
              ? matches.map((r) => str(r.value)).join(" | ")
              : r
                ? str(r.value)
                : fallback,
          unit: r ? str(r.unit) : "",
          method: r ? str(r.method) : "",
          authorId: str(r?.authorId),
          author:
            str(r?.authorId) === str(signed.signerId) && str(signed.signerId)
              ? str(signed.signedBy) || str(r?.authorId)
              : str(r?.authorName) || str(r?.authorId) || "Author not recorded",
          measuredAt: measurementInstant(r?.measuredAt),
          convention: str(findings.cylinderConvention) || "UNKNOWN",
          ...(!hasSnapshot
            ? { availability: "SOURCE_UNAVAILABLE", reason: "Signed snapshot unavailable." }
            : matches.length > 1
              ? {
                  availability: "AMBIGUOUS_SOURCE",
                  reason:
                    "Multiple retained rows have this field and eye; no value was selected automatically.",
                }
              : {}),
        });
      }
    const refs = e.status === "SIGNED" ? signed.refractions : e.draftRefractions;
    if (refs !== undefined && !Array.isArray(refs)) {
      issues.push({
        encounterId: e.id,
        message: "Retained refraction evidence has an unsupported shape.",
      });
      continue;
    }
    if (Array.isArray(refs)) {
      if (refs.length > 1000) throw new Error("Encounter refraction evidence exceeds its limit.");
      for (const [i, raw] of refs.entries()) {
        const r = obj(raw),
          source = obj(r.source),
          parsed = refractionSchema.safeParse(r.measurements),
          ref = parsed.success ? parsed.data : null,
          recordId = str(r.id),
          stage = ref?.stage || str(obj(r.measurements).stage) || "UNSUPPORTED";
        if (!ref)
          issues.push({
            encounterId: e.id,
            message: `Reviewed refraction ${recordId || i + 1} has an unsupported format; numeric comparison is unavailable.`,
          });
        if (
          ref?.measuredAt &&
          r.measuredAt &&
          measurementInstant(r.measuredAt) !== measurementInstant(ref.measuredAt)
        )
          issues.push({
            encounterId: e.id,
            message: `Reviewed refraction ${recordId || i + 1} has conflicting retained measurement timestamps; numeric comparison is unavailable.`,
          });
        const method = [
            str(source.kind),
            str(source.name),
            str(source.manufacturer),
            str(source.model),
            str(source.adapter),
            str(source.connectionId),
          ]
            .filter(Boolean)
            .join(" · "),
          methodKey = hash({
            kind: source.kind || null,
            name: source.name || null,
            manufacturer: source.manufacturer || null,
            model: source.model || null,
            adapter: source.adapter || null,
            connectionId: source.connectionId || null,
          });
        for (const eye of ["OD", "OS"] as const)
          for (const metric of [
            "sphere",
            "cylinder",
            "axis",
            "add",
            "kFlat",
            "kSteep",
            "refractionVA",
          ] as const) {
            const v = ref?.eyes[eye],
              originalEye = obj(obj(obj(r.measurements).eyes)[eye]);
            const retained =
              metric === "kFlat"
                ? obj(obj(originalEye.keratometry).flat).powerD
                : metric === "kSteep"
                  ? obj(obj(originalEye.keratometry).steep).powerD
                  : metric === "refractionVA"
                    ? obj(originalEye.visualAcuity).value
                    : originalEye[metric];
            const rawValue = ref
              ? metric === "kFlat"
                ? v?.keratometry?.flat.powerD
                : metric === "kSteep"
                  ? v?.keratometry?.steep.powerD
                  : metric === "refractionVA"
                    ? v?.visualAcuity?.value
                    : v?.[metric]
              : typeof retained === "string" || typeof retained === "number"
                ? retained
                : undefined;
            const unit = !ref
              ? ""
              : metric === "refractionVA"
                ? v?.visualAcuity?.notation || ""
                : metricDefinitions[metric].unit;
            add(e, {
              id: `${e.id}:REFRACTION:${recordId || i}:${metric}:${eye}`,
              metric,
              eye,
              stage,
              sourceKind: "REFRACTION",
              sourceSection:
                e.status === "SIGNED"
                  ? "Reviewed refraction retained at signing"
                  : "Current reviewed refraction on draft",
              sourceRecordId: recordId,
              sourceName: str(source.name) || "Source not recorded",
              sourceMessageId: str(source.messageId),
              method:
                ["DEVICE", "MANUAL"].includes(str(source.kind)) &&
                str(source.name).trim() &&
                !["unknown", "not recorded"].includes(str(source.name).trim().toLowerCase())
                  ? method
                  : "",
              methodKey,
              rawValue: rawValue === undefined ? "" : String(rawValue),
              unit,
              author: str(r.reviewerName) || "Reviewer not recorded",
              recordedAt: measurementInstant(r.recordedAt),
              measuredAt: ref ? measurementInstant(ref.measuredAt) : null,
              ...(ref?.measuredAt &&
              r.measuredAt &&
              measurementInstant(r.measuredAt) !== measurementInstant(ref.measuredAt)
                ? { measuredAt: null }
                : {}),
              convention: ref?.cylinderConvention || "UNKNOWN",
              sourceTimeZone: ref?.sourceTimeZone || "",
              sourceLocalTime: ref?.sourceLocalTime || "",
              ...(!ref
                ? {
                    availability: "SOURCE_UNAVAILABLE",
                    reason:
                      "Retained refraction format is unsupported; inspect the original encounter.",
                  }
                : {}),
            });
          }
      }
    }
    if (observations.length > 25000)
      throw new Error(
        "Longitudinal observations exceed the 25,000-row limit; no partial trend was calculated.",
      );
  }
  observations.sort(
    (a, b) =>
      (a.measuredAt || a.encounterAt).localeCompare(b.measuredAt || b.encounterAt) ||
      a.id.localeCompare(b.id),
  );
  return { observations, issues };
}

import { problemAccess } from "../src/lib/problems/service";
import { it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import { measurementObservations, type MeasurementEncounter } from "../src/lib/measurements/source";
import {
  selectObservations,
  compareObservations,
  measurementFilters,
} from "../src/lib/measurements/contract";
import {
  measurementEvidence,
  patientMeasurements,
  measurementCsv,
  measurementQuery,
} from "../src/lib/measurements/service";
import { problemFixture } from "./helpers/problem-fixture";
import { startEncounter, saveEncounter, signEncounter } from "../src/lib/services";
import { patientActivity, latestPatientChange } from "../src/lib/patient-activity";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
const date = "2026-01-02T16:00:00.000Z";
function encounter(
  id = "first",
  value = "16",
  extra: Partial<MeasurementEncounter> = {},
): MeasurementEncounter {
  return {
    id,
    version: 3,
    status: "SIGNED",
    createdAt: "2026-01-01T17:00:00.000Z",
    signedAt: "2026-01-03T17:00:00.000Z",
    signedBy: "Synthetic doctor",
    providerName: "Synthetic doctor",
    findings: { iopOD: "999" },
    signedSnapshot: {
      signerId: "doctor",
      signedBy: "Synthetic doctor",
      encounter: { findings: { cylinderConvention: "MINUS", iopOD: value } },
      measurements: [
        {
          id: id + ":iop",
          key: "iop",
          eye: "OD",
          value,
          unit: "mmHg",
          method: "Goldmann",
          measuredAt: date,
          authorId: "doctor",
        },
      ],
      refractions: [],
    },
    draftMeasurements: [],
    draftRefractions: [],
    ...extra,
  };
}
const iop = (e: MeasurementEncounter) =>
  measurementObservations([e]).observations.find((r) => r.metric === "iop" && r.eye === "OD")!;
function refraction(convention = "MINUS", stage = "OBJECTIVE") {
  return {
    id: "ref-source",
    measurements: {
      stage,
      cylinderConvention: convention,
      measuredAt: date,
      eyes: {
        OD: {
          sphere: "-1.25",
          cylinder: convention === "MINUS" ? "-0.50" : "+0.50",
          axis: 90,
          visualAcuity: { notation: "SNELLEN_FT", value: "20/25" },
        },
      },
    },
    source: {
      kind: "DEVICE",
      name: "Synthetic autorefractor",
      manufacturer: "Synthetic",
      model: "Demo",
      connectionId: "connection-a",
      messageId: "message-1",
    },
    recordedAt: "2026-01-02T17:00:00.000Z",
    measuredAt: date,
    reviewerName: "Synthetic reviewer",
  };
}
it("reads frozen signed measurements instead of live encounter findings", () => {
  const r = iop(encounter());
  expect(r.rawValue).toBe("16");
  expect(r.value).toBe(16);
  expect(r.comparable).toBe(true);
  expect(r.author).toBe("Synthetic doctor");
  expect(r.authorId).toBe("doctor");
});
it("retains zero as a numeric source while missing/unknown/not-assessed remain distinct", () => {
  expect(iop(encounter("zero", "0"))).toMatchObject({
    value: 0,
    availability: "NUMERIC",
    comparable: true,
  });
  for (const [v, kind] of [
    ["", "MISSING"],
    ["Unknown", "UNKNOWN"],
    ["Not assessed", "NOT_ASSESSED"],
  ])
    expect(iop(encounter("state", v))).toMatchObject({
      value: null,
      availability: kind,
      comparable: false,
    });
});
it("never partially parses qualifiers, exponential values, infinities or unsupported numeric magnitudes", () => {
  for (const v of ["16 mmHg", "16?", "1e3", "Infinity", "999999999999999999999999999999"]) {
    const r = iop(encounter("bad", v));
    expect(r.rawValue).toBe(v);
    expect(r.value).toBeNull();
    expect(r.comparable).toBe(false);
  }
});
it("requires recorded units/methods and exact measurement time without visit-time substitution", () => {
  for (const field of ["unit", "method", "measuredAt"]) {
    const e = encounter(),
      s = e.signedSnapshot as any;
    s.measurements[0][field] = "";
    const r = iop(e);
    expect(r.comparable).toBe(false);
    if (field === "measuredAt") expect(r.measuredAt).toBeNull();
  }
  const e = encounter();
  (e.signedSnapshot as any).measurements[0].unit = "kPa";
  expect(iop(e).comparable).toBe(false);
});
it("only compares identical recorded eye/stage/unit/method/convention/state context", () => {
  const a = iop(encounter("a", "16")),
    b = iop(encounter("b", "18"));
  expect(compareObservations(a, b)).toMatchObject({ compatible: true, difference: 2 });
  const changedMethod = encounter("method", "18");
  (changedMethod.signedSnapshot as any).measurements[0].method = "Tono-Pen";
  expect(compareObservations(a, iop(changedMethod)).compatible).toBe(false);
  const changedEye = encounter("eye", "18");
  (changedEye.signedSnapshot as any).measurements[0].eye = "OS";
  const os = measurementObservations([changedEye]).observations.find(
    (r) => r.metric === "iop" && r.eye === "OS",
  )!;
  expect(compareObservations(a, os).compatible).toBe(false);
  expect(compareObservations(a, a).compatible).toBe(false);
});
it("keeps draft evidence provisional and excludes it by default", () => {
  const e = encounter("draft", "20", {
      status: "DRAFT",
      draftMeasurements: [
        {
          key: "iop",
          eye: "OD",
          value: "20",
          unit: "mmHg",
          method: "Goldmann",
          measuredAt: date,
          authorId: "doctor",
        },
      ],
    }),
    a = iop(encounter()),
    b = iop(e);
  expect(b.state).toBe("DRAFT");
  expect(compareObservations(a, b).compatible).toBe(false);
  const rows = [a, b];
  expect(selectObservations(rows, {}, "America/Boise")).toHaveLength(1);
  expect(selectObservations(rows, { includeDrafts: true }, "America/Boise")).toHaveLength(2);
});
it("does not substitute live values for an absent signed snapshot and marks ambiguous retained rows", () => {
  const e = encounter("missing", "16", { signedSnapshot: null });
  expect(iop(e)).toMatchObject({ availability: "SOURCE_UNAVAILABLE", value: null });
  const d = encounter();
  (d.signedSnapshot as any).measurements.push({
    ...(d.signedSnapshot as any).measurements[0],
    value: "18",
  });
  expect(iop(d)).toMatchObject({ availability: "AMBIGUOUS_SOURCE", comparable: false });
});
it("preserves fallback signed finding text without inventing saved unit/method evidence", () => {
  const e = encounter();
  (e.signedSnapshot as any).measurements = [];
  const r = iop(e);
  expect(r.rawValue).toBe("16");
  expect(r.unit).toBe("");
  expect(r.method).toBe("");
  expect(r.comparable).toBe(false);
});
it("retains reviewed objective/subjective/lensometry stage and device provenance separately", () => {
  const e = encounter(),
    s = e.signedSnapshot as any;
  s.refractions = [refraction(), { ...refraction("MINUS", "SUBJECTIVE"), id: "subjective" }];
  const rows = measurementObservations([e]).observations.filter(
    (r) => r.metric === "sphere" && r.eye === "OD" && r.sourceKind === "REFRACTION",
  );
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({
    sourceRecordId: "ref-source",
    sourceMessageId: "message-1",
    author: "Synthetic reviewer",
    recordedAt: "2026-01-02T17:00:00.000Z",
  });
  expect(compareObservations(rows[0], rows[1]).compatible).toBe(false);
});
it("does not transpose opposite cylinder conventions and keeps circular axis values table-only", () => {
  const e = encounter();
  (e.signedSnapshot as any).refractions = [refraction(), { ...refraction("PLUS"), id: "plus" }];
  const rows = measurementObservations([e]).observations;
  const c = rows.filter(
    (r) => r.sourceKind === "REFRACTION" && r.eye === "OD" && r.metric === "cylinder",
  );
  expect(new Set(c.map((r) => r.rawValue))).toEqual(new Set(["-0.50", "+0.50"]));
  expect(compareObservations(c[0], c[1]).compatible).toBe(false);
  expect(
    rows.find((r) => r.sourceKind === "REFRACTION" && r.metric === "axis" && r.eye === "OD")
      ?.comparable,
  ).toBe(false);
});
it("keeps Snellen/near notation qualitative without converting it to another acuity scale", () => {
  const e = encounter();
  (e.signedSnapshot as any).refractions = [refraction()];
  const r = measurementObservations([e]).observations.find(
    (r) => r.metric === "refractionVA" && r.eye === "OD",
  )!;
  expect(r).toMatchObject({
    rawValue: "20/25",
    unit: "SNELLEN_FT",
    value: null,
    availability: "QUALITATIVE",
  });
});
it("keeps logMAR and decimal acuity in separate numeric groups with no conversion", () => {
  const e = encounter(),
    a = refraction(),
    b = { ...refraction(), id: "decimal" };
  (a.measurements.eyes.OD.visualAcuity as any) = { notation: "LOGMAR", value: "0.1" };
  (b.measurements.eyes.OD.visualAcuity as any) = { notation: "DECIMAL", value: "0.8" };
  (e.signedSnapshot as any).refractions = [a, b];
  const r = measurementObservations([e]).observations.filter(
    (r) => r.metric === "refractionVA" && r.eye === "OD",
  );
  expect(r.every((r) => r.comparable)).toBe(true);
  expect(compareObservations(r[0], r[1]).compatible).toBe(false);
});
it("discloses unsupported refraction formats and missing/conflicting measurement timestamps", () => {
  const e = encounter(),
    r = refraction();
  r.measuredAt = "2026-01-02T18:00:00.000Z";
  (e.signedSnapshot as any).refractions = [
    r,
    {
      id: "bad",
      measurements: { futureFormat: true, eyes: { OD: { sphere: "Original unparsed value" } } },
      source: {},
    },
  ];
  const d = measurementObservations([e]);
  expect(d.issues).toHaveLength(2);
  expect(
    d.observations.find(
      (r) => r.sourceRecordId === "bad" && r.metric === "sphere" && r.eye === "OD",
    ),
  ).toMatchObject({
    rawValue: "Original unparsed value",
    unit: "",
    value: null,
    availability: "SOURCE_UNAVAILABLE",
  });
  expect(
    d.observations.find(
      (r) => r.metric === "sphere" && r.sourceRecordId === "ref-source" && r.eye === "OD",
    )?.comparable,
  ).toBe(false);
});
it("filters measured versus visit clinic dates explicitly, including timezone boundaries and unknown times", () => {
  const r = iop(encounter()),
    unknown = { ...r, id: "unknown", measuredAt: null };
  expect(
    selectObservations(
      [r, unknown],
      { from: "2026-01-02", through: "2026-01-02" },
      "America/Boise",
    ),
  ).toHaveLength(1);
  expect(
    selectObservations(
      [r],
      { from: "2026-01-01", through: "2026-01-01", timeBasis: "VISIT" },
      "America/Boise",
    ),
  ).toHaveLength(1);
  expect(
    selectObservations(
      [{ ...r, measuredAt: "2026-01-03T01:00:00Z" }],
      { from: "2026-01-02", through: "2026-01-02" },
      "America/Boise",
    ),
  ).toHaveLength(1);
  expect(measurementFilters.safeParse({ from: "2026-02-01", through: "2026-01-01" }).success).toBe(
    false,
  );
  expect(() => measurementQuery(new URLSearchParams("includeDrafts=true"))).toThrow();
});
it("returns complete clinical source evidence and audits access without changing the chart latest-change stamp", async () => {
  const f = await problemFixture(owner),
    before = await owner.encounter.findUniqueOrThrow({ where: { id: f.encounterId } }),
    stamp = await inPractice(f.doctor.practiceId, (tx) =>
      latestPatientChange(tx, f.doctor.practiceId, f.patientId),
    );
  const d = await patientMeasurements(f.technician, f.patientId);
  expect(d.encounters).toHaveLength(1);
  expect(d.observations).toHaveLength(18);
  expect(await owner.encounter.findUniqueOrThrow({ where: { id: f.encounterId } })).toEqual(before);
  expect(
    await inPractice(f.doctor.practiceId, (tx) =>
      latestPatientChange(tx, f.doctor.practiceId, f.patientId),
    ),
  ).toEqual(stamp);
  expect(
    (await patientActivity(f.doctor, f.patientId, "access")).items.some(
      (i) => i.action === "MEASUREMENT_TRENDS_VIEWED",
    ),
  ).toBe(true);
});
it("loads current draft measurements and preserves immutable signed-source values", async () => {
  const f = await problemFixture(owner),
    e = await startEncounter(f.doctor, { patientId: f.patientId, template: "COMPREHENSIVE" }),
    v = await saveEncounter(
      f.doctor,
      e.id,
      e.version,
      {
        complaint: "Synthetic",
        assessment: "Synthetic",
        plan: "Synthetic",
        measuredAt: new Date().toISOString(),
        iopOD: "16",
        iopOS: "18",
        iopMethod: "Goldmann",
      },
      "",
      "",
    );
  let d = await patientMeasurements(f.doctor, f.patientId);
  expect(
    d.observations.find((r) => r.encounterId === e.id && r.metric === "iop" && r.eye === "OD")
      ?.state,
  ).toBe("DRAFT");
  await signEncounter(f.doctor, e.id, v);
  await expect(
    owner.measurement.updateMany({
      where: { encounterId: e.id, key: "iop", eye: "OD" },
      data: { value: "99" },
    }),
  ).rejects.toThrow(/immutable/);
  d = await patientMeasurements(f.doctor, f.patientId);
  expect(
    d.observations.find((r) => r.encounterId === e.id && r.metric === "iop" && r.eye === "OD")
      ?.rawValue,
  ).toBe("16");
});
it("exports all filtered source rows with formula-safe cells, exact raw values and provenance", async () => {
  const f = await problemFixture(owner),
    d = await patientMeasurements(f.doctor, f.patientId),
    row = d.observations[0];
  d.observations = [
    ...Array.from({ length: 30 }, (_, i) => ({
      ...row,
      id: "row" + i,
      metric: "iop" as const,
      eye: "OD" as const,
      rawValue: ' =SUM(1,2) "quoted"',
      method: "Goldmann",
    })),
  ];
  const csv = measurementCsv(d, { metric: "iop", eye: "OD" });
  expect(csv.split("\r\n")).toHaveLength(32);
  expect(csv).toContain('"\' =SUM(1,2) ""quoted"""');
  expect(csv).toContain('"source_record_id"');
  expect(measurementCsv(d, { eye: "OS" }).split("\r\n")).toHaveLength(2);
});
it("denies non-clinical, other-patient/practice, revoked and portal access", async () => {
  const f = await problemFixture(owner),
    other = await problemFixture(owner);
  await expect(patientMeasurements(f.desk, f.patientId)).rejects.toThrow();
  await expect(patientMeasurements(other.doctor, f.patientId)).rejects.toThrow(/Patient not found/);
  await owner.membership.updateMany({
    where: { userId: f.doctor.userId, practiceId: f.doctor.practiceId },
    data: { active: false },
  });
  await expect(patientMeasurements(f.doctor, f.patientId)).rejects.toThrow(/access changed/);
});

it("fails explicitly above the encounter/source bounds instead of returning truncated trends", () => {
  expect(() =>
    measurementEvidence(
      "synthetic",
      "UTC",
      Array.from({ length: 501 }, (_, i) => encounter("visit" + i)),
    ),
  ).toThrow(/500 encounters/);
  const e = encounter();
  (e.signedSnapshot as any).refractions = Array.from({ length: 1001 }, () => refraction());
  expect(() => measurementObservations([e])).toThrow(/refraction evidence exceeds/);
});
it("rejects the clinical source guard inside a portal-scoped transaction", async () => {
  const f = await problemFixture(owner);
  await expect(
    inPractice(f.doctor.practiceId, async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.portal_patient_id','synthetic-portal',true)`;
      await problemAccess(tx, f.doctor);
    }),
  ).rejects.toThrow(/portal/);
});

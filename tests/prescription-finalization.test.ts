import { beforeAll, afterAll, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import { problemFixture } from "./helpers/problem-fixture";
import { saveFitting, fittingWorkspace } from "../src/lib/contact-lenses/service";
import { finalizeFitting } from "../src/lib/contact-lenses/finalization";
import { issuePrescription, releasePrescription } from "../src/lib/services";
import { correctPrescription } from "../src/lib/prescriptions/corrections";
import {
  handoffRecordTx,
  releaseQueue,
  recordPrescriptionRelease,
} from "../src/lib/prescriptions/release";
import { prescriptionBasis, rxAccess } from "../src/lib/prescriptions/lifecycle";
const owner = makeClient(process.env.DIRECT_DATABASE_URL);
let f: Awaited<ReturnType<typeof problemFixture>>;
const fields = {
  eye: "OD",
  brand: "Synthetic daily",
  sphere: "-1.00",
  cylinder: "",
  axis: "",
  add: "",
  baseCurve: "8.6",
  diameter: "14.2",
  design: "Soft daily",
  wearSchedule: "Daily",
  replacementSchedule: "Daily",
  notes: "CONFIDENTIAL FITTING ONLY",
  state: "ACTIVE",
};
const eye = {
  sphere: "-1.00",
  cylinder: "",
  axis: "",
  add: "",
  brand: "Synthetic daily",
  baseCurve: "8.6",
  diameter: "14.2",
};
beforeAll(async () => {
  f = await problemFixture(owner);
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
async function fitting(followups = false) {
  const visit = (await fittingWorkspace(f.doctor, f.patientId)).encounters[0],
    base = {
      patientId: f.patientId,
      encounterId: visit.id,
      encounterVersion: visit.version,
      reason: "Private fitting clinical context",
      reviewed: true,
    };
  const r = await saveFitting(f.doctor, {
    ...base,
    episodeId: "",
    version: 0,
    kind: "OPEN",
    title: "Synthetic finalization fitting",
    operationKey: randomUUID(),
  });
  let version = 1;
  for (const side of ["OD", "OS"])
    await saveFitting(f.doctor, {
      ...base,
      episodeId: r.episodeId,
      version: version++,
      kind: "TRIAL",
      trialId: "",
      trialVersion: 0,
      fields: { ...fields, eye: side },
      operationKey: randomUUID(),
    });
  if (followups) {
    const e = (await fittingWorkspace(f.doctor, f.patientId)).episodes.find(
      (e) => e.id === r.episodeId,
    )!;
    for (const trial of e.trials)
      await saveFitting(f.doctor, {
        ...base,
        episodeId: r.episodeId,
        version: version++,
        kind: "FOLLOW_UP",
        trialId: trial.id,
        trialVersion: 1,
        seenOn: "2026-01-01",
        comfort: "GOOD",
        vision: "20/20",
        fit: "Private fit evidence",
        assessment: "CONFIDENTIAL FITTING ONLY",
        outcome: "CONTINUE",
        nextFollowUpOn: "",
        operationKey: randomUUID(),
      });
  }
  return r.episodeId;
}
async function command(id: string) {
  const e = (await fittingWorkspace(f.doctor, f.patientId)).episodes.find((e) => e.id === id)!;
  return {
    patientId: f.patientId,
    episodeId: id,
    episodeVersion: e.version,
    basisFingerprint: e.basisFingerprint,
    operationKey: randomUUID(),
    eyes: Object.fromEntries(
      ["OD", "OS"].map((eye) => {
        const trial = e.trials.find((t) => t.fields.eye === eye)!,
          follow = e.events.find(
            (event) =>
              event.kind === "FOLLOW_UP" &&
              event.payload.trialId === trial.id &&
              !e.voided.includes(event.id),
          );
        return [
          eye,
          {
            trialId: trial.id,
            trialVersion: trial.version,
            followUpId: follow?.id ?? "",
            noFollowUpReason: follow ? "" : "Explicit clinician reason for no follow-up",
          },
        ];
      }),
    ),
    final: {
      expiresAt: "2030-01-01",
      medicalReason: "",
      parameters: { OD: eye, OS: eye, notes: "Final lens instructions" },
    },
    reason: "PRIVATE FINALIZATION REVIEW",
    adjustmentReason: "",
    reviewed: true,
  };
}
async function handoff(id: string) {
  return inPractice(f.desk.practiceId, (tx) => handoffRecordTx(tx, f.desk, id));
}
async function receipt(id: string) {
  const row = await handoff(id);
  return {
    prescriptionId: id,
    basisFingerprint: row!.releaseBasis,
    operationKey: randomUUID(),
    outcome: "ACKNOWLEDGED",
    acknowledgment: "Synthetic retained signed receipt reference",
    reviewed: true,
  };
}
it("issues from reviewed bilateral trial/follow-up evidence, preserving source and pending delivery", async () => {
  const id = await fitting(true),
    before = await owner.encounter.findUniqueOrThrow({ where: { id: f.encounterId } }),
    result = await finalizeFitting(f.doctor, await command(id));
  const rx = await owner.prescription.findUniqueOrThrow({
      where: { id: result.prescriptionId },
      include: { release: true },
    }),
    finalization = await owner.contactLensFinalization.findFirstOrThrow({
      where: { episodeId: id },
    });
  expect(rx.kind).toBe("CONTACT_LENS");
  expect(rx.release).toBeNull();
  expect(rx.parameters).toEqual({ OD: eye, OS: eye, notes: "Final lens instructions" });
  expect(rx.issuedSnapshot).toMatchObject({
    fittingSource: { episodeId: id, reviewerId: f.doctor.userId },
  });
  expect(finalization.sourceSnapshot).toEqual(
    (rx.issuedSnapshot as { fittingSource: unknown }).fittingSource,
  );
  expect(await owner.encounter.findUniqueOrThrow({ where: { id: f.encounterId } })).toEqual(before);
  expect((await releaseQueue(f.desk, {})).rows.some((r) => r.id === rx.id)).toBe(true);
});
it("requires an explicit no-follow-up reason for each selected eye and a reason for adjusted final values", async () => {
  const id = await fitting(),
    d = await command(id),
    eyes = d.eyes as Record<string, { noFollowUpReason: string }>;
  await expect(
    finalizeFitting(f.doctor, {
      ...d,
      eyes: { ...eyes, OD: { ...eyes.OD, noFollowUpReason: "" } },
    }),
  ).rejects.toThrow(/document why/);
  const changed = {
    ...d,
    final: { ...d.final, parameters: { ...d.final.parameters, OD: { ...eye, sphere: "-1.50" } } },
  };
  await expect(finalizeFitting(f.doctor, changed)).rejects.toThrow(/adjusted/);
  await finalizeFitting(f.doctor, {
    ...changed,
    adjustmentReason: "Clinician reviewed final adjustment",
  });
});
it("replays an unchanged issuance retry without a second prescription and rejects changed retry contents", async () => {
  const id = await fitting(),
    d = await command(id),
    a = await finalizeFitting(f.doctor, d),
    b = await finalizeFitting(f.doctor, d);
  expect(a).toEqual(b);
  await expect(finalizeFitting(f.doctor, { ...d, reason: "Different reason" })).rejects.toThrow(
    /retry key/,
  );
  await expect(finalizeFitting(f.doctor, { ...d, operationKey: randomUUID() })).rejects.toThrow(
    /already has/,
  );
  expect(await owner.contactLensFinalization.count({ where: { episodeId: id } })).toBe(1);
});
it("allows only one competing finalization", async () => {
  const id = await fitting(),
    d = await command(id),
    results = await Promise.allSettled([
      finalizeFitting(f.doctor, d),
      finalizeFitting(f.doctor, { ...d, operationKey: randomUUID() }),
    ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
});
it("rejects stale fitting evidence including later voiding of a reviewed follow-up", async () => {
  const id = await fitting(true),
    d = await command(id),
    e = (await fittingWorkspace(f.doctor, f.patientId)).episodes.find((e) => e.id === id)!,
    visit = (await fittingWorkspace(f.doctor, f.patientId)).encounters[0];
  await saveFitting(f.doctor, {
    patientId: f.patientId,
    episodeId: id,
    version: e.version,
    kind: "VOID_RECORD",
    eventId: String((d.eyes as Record<string, { followUpId: string }>).OD.followUpId),
    encounterId: visit.id,
    encounterVersion: visit.version,
    reason: "Reviewed mistaken follow-up",
    reviewed: true,
    operationKey: randomUUID(),
  });
  await expect(finalizeFitting(f.doctor, d)).rejects.toThrow(/evidence changed/);
  const fresh = await command(id);
  await expect(finalizeFitting(f.doctor, { ...fresh, eyes: d.eyes })).rejects.toThrow(/unvoided/);
});
it("rejects wrong-eye trials, foreign episode references and paused/error fittings", async () => {
  const id = await fitting(),
    d = await command(id),
    eyes = d.eyes as Record<string, unknown>;
  await expect(
    finalizeFitting(f.doctor, { ...d, eyes: { OD: eyes.OS, OS: eyes.OD } }),
  ).rejects.toThrow(/current active trial/);
  const visit = (await fittingWorkspace(f.doctor, f.patientId)).encounters[0];
  await saveFitting(f.doctor, {
    patientId: f.patientId,
    episodeId: id,
    version: d.episodeVersion,
    kind: "STATUS",
    state: "PAUSED",
    encounterId: visit.id,
    encounterVersion: visit.version,
    reason: "Pause fitting review",
    reviewed: true,
    operationKey: randomUUID(),
  });
  await expect(finalizeFitting(f.doctor, await command(id))).rejects.toThrow(/open or closed/);
  const other = await problemFixture(owner);
  await expect(finalizeFitting(other.doctor, await command(id))).rejects.toThrow(
    /evidence changed/,
  );
});
it("blocks technician, desk, revoked and portal finalization access", async () => {
  const id = await fitting(),
    d = await command(id);
  await expect(finalizeFitting(f.technician, d)).rejects.toThrow();
  await expect(finalizeFitting(f.desk, d)).rejects.toThrow();
  await expect(
    inPractice(f.doctor.practiceId, async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.portal_patient_id',${f.patientId},true)`;
      await rxAccess(tx, f.doctor, "sign");
    }),
  ).rejects.toThrow(/Staff access/);
  const other = await problemFixture(owner);
  await owner.membership.update({
    where: {
      userId_practiceId: { userId: other.doctor.userId, practiceId: other.doctor.practiceId },
    },
    data: { active: false },
  });
  await expect(finalizeFitting(other.doctor, d)).rejects.toThrow(/access changed/);
});
it("rolls back invalid prescription issuance without leaving a finalization", async () => {
  const id = await fitting(),
    d = await command(id),
    count = await owner.prescription.count({ where: { patientId: f.patientId } });
  await expect(
    finalizeFitting(f.doctor, { ...d, final: { ...d.final, expiresAt: "2020-01-01" } }),
  ).rejects.toThrow();
  expect(await owner.contactLensFinalization.count({ where: { episodeId: id } })).toBe(0);
  expect(await owner.prescription.count({ where: { patientId: f.patientId } })).toBe(count);
});
it("preserves issued values after later fitting changes and keeps linked correction status accurate", async () => {
  const id = await fitting(),
    d = await command(id),
    r = await finalizeFitting(f.doctor, d),
    original = await owner.prescription.findUniqueOrThrow({
      where: { id: r.prescriptionId },
      include: { release: true },
    });
  const e = (await fittingWorkspace(f.doctor, f.patientId)).episodes.find((e) => e.id === id)!,
    visit = (await fittingWorkspace(f.doctor, f.patientId)).encounters[0],
    trial = e.trials[0];
  await saveFitting(f.doctor, {
    patientId: f.patientId,
    episodeId: id,
    version: e.version,
    kind: "TRIAL",
    trialId: trial.id,
    trialVersion: 1,
    fields: { ...trial.fields, sphere: "-2.00" },
    encounterId: visit.id,
    encounterVersion: visit.version,
    reason: "Later clinical review",
    reviewed: true,
    operationKey: randomUUID(),
  });
  expect(
    await owner.prescription.findUniqueOrThrow({
      where: { id: r.prescriptionId },
      include: { release: true },
    }),
  ).toEqual(original);
  await correctPrescription(f.doctor, {
    prescriptionId: r.prescriptionId,
    basisFingerprint: prescriptionBasis(original),
    operationKey: randomUUID(),
    reason: "Void original final prescription",
    reviewed: true,
    kind: "VOID",
  });
  expect(
    (await fittingWorkspace(f.doctor, f.patientId)).episodes.find((e) => e.id === id)!.finalization
      ?.prescriptionState,
  ).toBe("VOIDED");
});
it("keeps finalization immutable and rejects a mismatched direct source insert", async () => {
  const id = await fitting(),
    r = await finalizeFitting(f.doctor, await command(id)),
    row = await owner.contactLensFinalization.findFirstOrThrow({ where: { episodeId: id } });
  await expect(
    owner.contactLensFinalization.update({
      where: { id: row.id },
      data: { reason: "Silent edit" },
    }),
  ).rejects.toThrow();
  const otherId = await fitting();
  await expect(
    inPractice(f.doctor.practiceId, async (tx) => {
      await rxAccess(tx, f.doctor, "sign");
      await tx.contactLensFinalization.create({
        data: {
          ...row,
          id: randomUUID(),
          episodeId: otherId,
          prescriptionId: r.prescriptionId,
          operationKey: randomUUID(),
          sourceSnapshot: {},
        },
      });
    }),
  ).rejects.toThrow();
});
it("returns handoff document fields without clinical fitting sources and keeps front-desk clinical reads blocked", async () => {
  const id = await fitting(true),
    r = await finalizeFitting(f.doctor, await command(id)),
    doc = await handoff(r.prescriptionId);
  expect(JSON.stringify(doc)).not.toContain("CONFIDENTIAL FITTING ONLY");
  expect(JSON.stringify(doc)).not.toContain("PRIVATE FINALIZATION REVIEW");
  expect(doc?.issuedSnapshot).not.toHaveProperty("fittingSource");
  await expect(fittingWorkspace(f.desk, f.patientId)).rejects.toThrow();
});
it("records attributed delivery and replays a retry without duplicating evidence", async () => {
  const id = await fitting(),
    r = await finalizeFitting(f.doctor, await command(id)),
    d = await receipt(r.prescriptionId);
  const a = await recordPrescriptionRelease(f.desk, d),
    b = await recordPrescriptionRelease(f.desk, d);
  expect(a).toEqual(b);
  expect(
    (
      await owner.prescriptionRelease.findUniqueOrThrow({
        where: { prescriptionId: r.prescriptionId },
      })
    ).witnessId,
  ).toBe(f.desk.userId);
  await expect(
    recordPrescriptionRelease(f.desk, { ...d, acknowledgment: "Changed receipt reference" }),
  ).rejects.toThrow(/retry key/);
  expect(
    (await releaseQueue(f.desk, { state: "PENDING" })).rows.some((r) => r.id === d.prescriptionId),
  ).toBe(false);
  expect(
    (await releaseQueue(f.desk, { state: "RECORDED" })).rows.some((r) => r.id === d.prescriptionId),
  ).toBe(true);
});
it("requires explicit delivery review and detects a concurrent recorded release", async () => {
  const id = await fitting(),
    r = await finalizeFitting(f.doctor, await command(id)),
    d = await receipt(r.prescriptionId);
  await expect(recordPrescriptionRelease(f.desk, { ...d, reviewed: false })).rejects.toThrow();
  await releasePrescription(
    f.technician,
    r.prescriptionId,
    "REFUSED",
    "Other staff recorded refusal",
  );
  await expect(recordPrescriptionRelease(f.desk, d)).rejects.toThrow(/evidence changed/);
});
it("serializes delivery against void/correction and excludes superseded, voided and expired release work", async () => {
  const id = await fitting(),
    r = await finalizeFitting(f.doctor, await command(id)),
    d = await receipt(r.prescriptionId),
    rx = await owner.prescription.findUniqueOrThrow({
      where: { id: r.prescriptionId },
      include: { release: true },
    });
  await correctPrescription(f.doctor, {
    prescriptionId: rx.id,
    basisFingerprint: prescriptionBasis(rx),
    operationKey: randomUUID(),
    kind: "VOID",
    reason: "Synthetic void before handoff",
    reviewed: true,
  });
  await expect(recordPrescriptionRelease(f.desk, d)).rejects.toThrow(/current/);
  expect((await releaseQueue(f.desk, {})).rows.some((r) => r.id === rx.id)).toBe(false);
});
it("isolates release queue by tenant and validates safe filters", async () => {
  const other = await problemFixture(owner);
  expect((await releaseQueue(other.desk, {})).total).toBe(0);
  await expect(releaseQueue(f.desk, { kind: "UNKNOWN" })).rejects.toThrow();
  await expect(
    inPractice(f.desk.practiceId, async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.portal_patient_id',${f.patientId},true)`;
      await rxAccess(tx, f.desk, "patients");
    }),
  ).rejects.toThrow();
});
it("paginates all matching queue records and searches full names or MRN", async () => {
  const other = await problemFixture(owner),
    patient = await owner.patient.findUniqueOrThrow({ where: { id: other.patientId } });
  for (let i = 0; i < 27; i++)
    await issuePrescription(other.doctor, {
      patientId: other.patientId,
      kind: "SPECTACLE",
      expiresAt: "2030-01-01",
      medicalReason: "",
      parameters: { OD: eye, OS: eye, notes: "" },
    });
  const a = await releaseQueue(other.desk, { q: patient.mrn }),
    b = await releaseQueue(other.desk, { q: patient.mrn, page: 2 });
  expect(a.total).toBe(27);
  expect(a.rows).toHaveLength(25);
  expect(b.rows).toHaveLength(2);
  expect(new Set([...a.rows, ...b.rows].map((r) => r.id)).size).toBe(27);
  expect(
    (await releaseQueue(other.desk, { q: `${patient.firstName} ${patient.lastName}` })).total,
  ).toBe(27);
  expect((await releaseQueue(other.desk, { kind: "CONTACT_LENS" })).total).toBe(0);
});

it("closing a fitting does not issue a prescription; explicit review can finalize a closed fitting", async () => {
  const id = await fitting(),
    d = await command(id),
    visit = (await fittingWorkspace(f.doctor, f.patientId)).encounters[0];
  await saveFitting(f.doctor, {
    patientId: f.patientId,
    episodeId: id,
    version: d.episodeVersion,
    kind: "STATUS",
    state: "CLOSED",
    encounterId: visit.id,
    encounterVersion: visit.version,
    reason: "Close clinical fitting episode",
    reviewed: true,
    operationKey: randomUUID(),
  });
  expect(await owner.contactLensFinalization.count({ where: { episodeId: id } })).toBe(0);
  const result = await finalizeFitting(f.doctor, await command(id));
  expect(result.prescriptionId).toBeTruthy();
});
it("serializes a new delivery command against correction so only one reviewed action succeeds", async () => {
  const id = await fitting(),
    r = await finalizeFitting(f.doctor, await command(id)),
    d = await receipt(r.prescriptionId),
    rx = await owner.prescription.findUniqueOrThrow({
      where: { id: r.prescriptionId },
      include: { release: true },
    });
  const result = await Promise.allSettled([
    recordPrescriptionRelease(f.desk, d),
    correctPrescription(f.doctor, {
      prescriptionId: rx.id,
      basisFingerprint: prescriptionBasis(rx),
      operationKey: randomUUID(),
      kind: "VOID",
      reason: "Concurrent clinical correction",
      reviewed: true,
    }),
  ]);
  expect(result.filter((r) => r.status === "fulfilled")).toHaveLength(1);
});
it("rejects malformed adjusted final optical fields using the trial format checks", async () => {
  const id = await fitting(),
    d = await command(id);
  for (const change of [
    { sphere: "0x10" },
    { cylinder: "Infinity" },
    { baseCurve: "99" },
    { diameter: "-1" },
  ])
    await expect(
      finalizeFitting(f.doctor, {
        ...d,
        final: { ...d.final, parameters: { ...d.final.parameters, OD: { ...eye, ...change } } },
        adjustmentReason: "Reviewed explicit adjustment",
        operationKey: randomUUID(),
      }),
    ).rejects.toThrow();
  expect(await owner.contactLensFinalization.count({ where: { episodeId: id } })).toBe(0);
});

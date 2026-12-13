import { beforeAll, afterAll, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { inPractice, db } from "../src/lib/db";
import { problemFixture } from "./helpers/problem-fixture";
import { saveFitting, fittingWorkspace, fittingRecordTx } from "../src/lib/contact-lenses/service";
import { rxAccess } from "../src/lib/prescriptions/lifecycle";
import { trialFields, type FittingWorkspace } from "../src/lib/contact-lenses/contract";
import { patientActivity, latestPatientChange } from "../src/lib/patient-activity";
import { startEncounter, saveEncounter } from "../src/lib/services";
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
  wearSchedule: "As reviewed",
  replacementSchedule: "Daily",
  notes: "Synthetic trial instructions",
  state: "ACTIVE",
};
async function base(episodeId = "") {
  const w = await fittingWorkspace(f.doctor, f.patientId),
    e = w.episodes.find((e) => e.id === episodeId),
    visit = w.encounters.find((e) => e.id === f.encounterId)!;
  return {
    patientId: f.patientId,
    episodeId,
    version: e?.version ?? 0,
    encounterId: visit.id,
    encounterVersion: visit.version,
    reason: "Synthetic reviewed fitting evidence",
    reviewed: true,
    operationKey: randomUUID(),
  };
}
async function open() {
  const r = await saveFitting(f.doctor, {
    ...(await base()),
    kind: "OPEN",
    title: "Synthetic daily fitting",
  });
  return r.episodeId;
}
async function add(id: string, eye = "OD") {
  await saveFitting(f.doctor, {
    ...(await base(id)),
    kind: "TRIAL",
    trialId: "",
    trialVersion: 0,
    fields: { ...fields, eye },
  });
  return (await episode(id)).trials.at(-1)!;
}
async function episode(id: string) {
  return (await fittingWorkspace(f.doctor, f.patientId)).episodes.find((e) => e.id === id)!;
}
async function dispense(id: string, trialId: string, trialVersion: number) {
  return {
    ...(await base(id)),
    kind: "DISPENSE",
    trialId,
    trialVersion,
    dispensedOn: "2026-01-01",
    quantity: 2,
    instructions: "Synthetic reviewed lens handoff",
  };
}
async function follow(id: string, trialId: string, trialVersion: number) {
  return {
    ...(await base(id)),
    kind: "FOLLOW_UP",
    trialId,
    trialVersion,
    seenOn: "2026-01-02",
    comfort: "NOT_ASSESSED",
    vision: "20/20 as recorded",
    fit: "Synthetic fit observation",
    assessment: "Synthetic clinician follow-up assessment",
    outcome: "REVIEW_NEEDED",
    nextFollowUpOn: "2027-01-02",
  };
}
beforeAll(async () => {
  f = await problemFixture(owner);
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
it("opens an encounter-linked trial-only episode and preserves laterality across revisions", async () => {
  const id = await open(),
    od = await add(id),
    os = await add(id, "OS");
  await saveFitting(f.doctor, {
    ...(await base(id)),
    kind: "TRIAL",
    trialId: od.id,
    trialVersion: od.version,
    fields: { ...fields, sphere: "-1.50" },
  });
  const e = await episode(id);
  expect(e.trials.find((t) => t.id === od.id)?.version).toBe(2);
  expect(e.trials.find((t) => t.id === os.id)?.fields.eye).toBe("OS");
  expect(e.events.find((e) => e.kind === "TRIAL")?.payload.fields).toMatchObject({
    sphere: "-1.00",
  });
  await expect(
    saveFitting(f.doctor, {
      ...(await base(id)),
      kind: "TRIAL",
      trialId: od.id,
      trialVersion: 2,
      fields: { ...fields, eye: "OS" },
    }),
  ).rejects.toThrow(/eye identity/);
});
it("ties handoffs to an exact trial version and retains evidence after a new trial revision", async () => {
  const id = await open(),
    trial = await add(id),
    handoff = await saveFitting(f.technician, await dispense(id, trial.id, 1));
  await saveFitting(f.doctor, {
    ...(await base(id)),
    kind: "TRIAL",
    trialId: trial.id,
    trialVersion: 1,
    fields: { ...fields, sphere: "-2.00" },
  });
  const e = await episode(id);
  expect(e.events.find((e) => e.id === handoff.eventId)?.payload).toMatchObject({
    trialId: trial.id,
    trialVersion: 1,
    quantity: 2,
  });
  await expect(saveFitting(f.technician, await dispense(id, trial.id, 1))).rejects.toThrow(
    /current active/,
  );
});
it("records eye-specific follow-up, recommendation, and explicit outcome without scheduling or changing a trial", async () => {
  const id = await open(),
    trial = await add(id),
    taskCount = await owner.workTask.count({ where: { patientId: f.patientId } }),
    appointments = await owner.appointment.count({ where: { patientId: f.patientId } });
  await saveFitting(f.doctor, { ...(await follow(id, trial.id, 1)), outcome: "DISCONTINUE" });
  const e = await episode(id);
  expect(e.trials[0].fields.state).toBe("ACTIVE");
  expect(e.events.at(-1)?.payload).toMatchObject({
    comfort: "NOT_ASSESSED",
    outcome: "DISCONTINUE",
    nextFollowUpOn: "2027-01-02",
  });
  expect(await owner.workTask.count({ where: { patientId: f.patientId } })).toBe(taskCount);
  expect(await owner.appointment.count({ where: { patientId: f.patientId } })).toBe(appointments);
});
it("does not issue a final prescription, record release, change stock, or rewrite signed exam evidence", async () => {
  const before = await owner.encounter.findUniqueOrThrow({ where: { id: f.encounterId } }),
    count = await owner.prescription.count({ where: { patientId: f.patientId } }),
    stock = await owner.inventoryMovement.count({ where: { practiceId: f.doctor.practiceId } }),
    releases = await owner.prescriptionRelease.count({
      where: { practiceId: f.doctor.practiceId },
    });
  const id = await open(),
    trial = await add(id);
  await saveFitting(f.doctor, await dispense(id, trial.id, 1));
  await saveFitting(f.doctor, await follow(id, trial.id, 1));
  expect(await owner.encounter.findUniqueOrThrow({ where: { id: f.encounterId } })).toEqual(before);
  expect(await owner.prescription.count({ where: { patientId: f.patientId } })).toBe(count);
  expect(await owner.inventoryMovement.count({ where: { practiceId: f.doctor.practiceId } })).toBe(
    stock,
  );
  expect(
    await owner.prescriptionRelease.count({ where: { practiceId: f.doctor.practiceId } }),
  ).toBe(releases);
});
it("marks mistaken handoffs and follow-ups entered in error without removing their original evidence", async () => {
  const id = await open(),
    trial = await add(id),
    r = await saveFitting(f.doctor, await dispense(id, trial.id, 1));
  await saveFitting(f.doctor, { ...(await base(id)), kind: "VOID_RECORD", eventId: r.eventId });
  const e = await episode(id);
  expect(e.voided).toContain(r.eventId);
  expect(e.events.find((e) => e.id === r.eventId)?.payload.quantity).toBe(2);
  await expect(
    saveFitting(f.doctor, { ...(await base(id)), kind: "VOID_RECORD", eventId: r.eventId }),
  ).rejects.toThrow(/unvoided/);
  await expect(
    saveFitting(f.doctor, { ...(await base(id)), kind: "VOID_RECORD", eventId: e.events[0].id }),
  ).rejects.toThrow(/unvoided/);
});
it("supports pause, close, explicit reopen and a terminal entered-in-error episode", async () => {
  const id = await open(),
    trial = await add(id);
  for (const state of ["PAUSED", "OPEN", "CLOSED", "OPEN", "ENTERED_IN_ERROR"]) {
    await saveFitting(f.doctor, { ...(await base(id)), kind: "STATUS", state });
    if (state !== "OPEN")
      await expect(saveFitting(f.doctor, await dispense(id, trial.id, 1))).rejects.toThrow(
        /Reopen/,
      );
  }
  await expect(
    saveFitting(f.doctor, { ...(await base(id)), kind: "STATUS", state: "OPEN" }),
  ).rejects.toThrow(/Reopen/);
});
it("makes unchanged retries durable and rejects changed retry contents", async () => {
  const command = { ...(await base()), kind: "OPEN", title: "Retry synthetic fitting" };
  const [a, b] = await Promise.all([
    saveFitting(f.doctor, command),
    saveFitting(f.doctor, command),
  ]);
  expect(a).toEqual(b);
  await expect(saveFitting(f.doctor, { ...command, title: "Different title" })).rejects.toThrow(
    /retry key/,
  );
  expect(await owner.contactLensEvent.count({ where: { episodeId: a.episodeId } })).toBe(1);
});
it("rejects stale episode edits and permits only one competing save", async () => {
  const id = await open(),
    b = await base(id),
    command = { ...b, kind: "TRIAL", trialId: "", trialVersion: 0, fields };
  const result = await Promise.allSettled([
    saveFitting(f.doctor, command),
    saveFitting(f.doctor, {
      ...command,
      operationKey: randomUUID(),
      fields: { ...fields, eye: "OS" },
    }),
  ]);
  expect(result.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  await expect(saveFitting(f.doctor, { ...command, operationKey: randomUUID() })).rejects.toThrow(
    /Fitting changed/,
  );
});
it("requires review of the current linked encounter version", async () => {
  const draft = await startEncounter(f.doctor, {
      patientId: f.patientId,
      template: "CONTACT_LENS",
    }),
    command = {
      ...(await base()),
      kind: "OPEN",
      title: "Stale visit synthetic fitting",
      encounterId: draft.id,
      encounterVersion: draft.version,
    };
  await saveEncounter(
    f.doctor,
    draft.id,
    draft.version,
    { complaint: "Updated synthetic visit", measuredAt: new Date().toISOString() },
    "",
    "",
  );
  await expect(saveFitting(f.doctor, command)).rejects.toThrow(/Linked encounter changed/);
});
it("restricts clinician actions while allowing technician trial handoffs", async () => {
  const id = await open(),
    trial = await add(id);
  await saveFitting(f.technician, await dispense(id, trial.id, 1));
  await expect(saveFitting(f.technician, await follow(id, trial.id, 1))).rejects.toThrow();
  await expect(
    saveFitting(f.technician, {
      ...(await base(id)),
      kind: "TRIAL",
      trialId: "",
      trialVersion: 0,
      fields,
    }),
  ).rejects.toThrow();
  await expect(saveFitting(f.desk, await dispense(id, trial.id, 1))).rejects.toThrow();
  await expect(fittingWorkspace(f.desk, f.patientId)).rejects.toThrow();
});
it("rejects foreign patients, episodes, trials, encounters and revoked memberships", async () => {
  const id = await open(),
    trial = await add(id),
    other = await problemFixture(owner);
  await expect(
    saveFitting(f.doctor, {
      ...(await base(id)),
      kind: "STATUS",
      state: "CLOSED",
      patientId: other.patientId,
    }),
  ).rejects.toThrow();
  await expect(
    saveFitting(f.doctor, {
      ...(await base()),
      kind: "OPEN",
      title: "Foreign visit",
      encounterId: other.encounterId,
    }),
  ).rejects.toThrow();
  const second = await open();
  await expect(saveFitting(f.doctor, await dispense(second, trial.id, 1))).rejects.toThrow(
    /current active/,
  );
  await owner.membership.update({
    where: {
      userId_practiceId: { userId: other.doctor.userId, practiceId: other.doctor.practiceId },
    },
    data: { active: false },
  });
  await expect(fittingWorkspace(other.doctor, other.patientId)).rejects.toThrow(/access changed/);
});
it("blocks portal and nonclinical database reads", async () => {
  const id = await open();
  await expect(
    inPractice(f.doctor.practiceId, async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.portal_patient_id',${f.patientId},true)`;
      return fittingRecordTx(tx, f.doctor, f.patientId);
    }),
  ).rejects.toThrow(/Staff access/);
  const rows = await inPractice(f.desk.practiceId, async (tx) => {
    await rxAccess(tx, f.desk, "patients");
    return tx.contactLensEvent.findMany({ where: { episodeId: id } });
  });
  expect(rows).toHaveLength(0);
  const foreign = await inPractice("unrelated", (tx) =>
    tx.contactLensEvent.findMany({ where: { episodeId: id } }),
  );
  expect(foreign).toHaveLength(0);
});
it("keeps event records immutable and guards direct out-of-sequence writes", async () => {
  const id = await open(),
    row = await owner.contactLensEvent.findUniqueOrThrow({ where: { id } });
  await expect(
    owner.contactLensEvent.update({ where: { id }, data: { reason: "Silent change" } }),
  ).rejects.toThrow();
  await expect(owner.contactLensEvent.delete({ where: { id } })).rejects.toThrow();
  await expect(
    inPractice(f.doctor.practiceId, async (tx) => {
      await rxAccess(tx, f.doctor, "sign");
      await tx.contactLensEvent.create({
        data: {
          ...row,
          id: randomUUID(),
          operationKey: randomUUID(),
          version: 5,
          kind: "STATUS",
          payload: { state: "CLOSED" },
          encounterSnapshot: row.encounterSnapshot!,
        },
      });
    }),
  ).rejects.toThrow(/Fitting changed/);
});
it("rejects malformed optical values and wrong review, quantities or future dates", async () => {
  for (const value of [
    { sphere: "1foo" },
    { baseCurve: "0" },
    { diameter: "-1" },
    { cylinder: "-1.00", axis: "" },
    { axis: "181" },
    { eye: "OU" },
    { sphere: "Infinity" },
  ])
    expect(trialFields.safeParse({ ...fields, ...value }).success).toBe(false);
  const id = await open(),
    trial = await add(id);
  await expect(
    saveFitting(f.doctor, { ...(await dispense(id, trial.id, 1)), quantity: 0 }),
  ).rejects.toThrow();
  await expect(
    saveFitting(f.doctor, { ...(await dispense(id, trial.id, 1)), dispensedOn: "2099-01-01" }),
  ).rejects.toThrow(/future/);
  await expect(
    saveFitting(f.doctor, { ...(await follow(id, trial.id, 1)), nextFollowUpOn: "2020-01-01" }),
  ).rejects.toThrow(/dates/);
  await expect(
    saveFitting(f.doctor, {
      ...(await base()),
      kind: "OPEN",
      title: "Invalid review",
      reviewed: false,
    }),
  ).rejects.toThrow();
});
it("discontinued trials cannot receive handoffs or follow-ups and trial version retries cannot overwrite history", async () => {
  const id = await open(),
    trial = await add(id);
  await saveFitting(f.doctor, {
    ...(await base(id)),
    kind: "TRIAL",
    trialId: trial.id,
    trialVersion: 1,
    fields: { ...fields, state: "DISCONTINUED" },
  });
  await expect(saveFitting(f.doctor, await dispense(id, trial.id, 2))).rejects.toThrow(
    /current active/,
  );
  await expect(saveFitting(f.doctor, await follow(id, trial.id, 2))).rejects.toThrow(
    /current active/,
  );
  await expect(
    saveFitting(f.doctor, {
      ...(await base(id)),
      kind: "TRIAL",
      trialId: trial.id,
      trialVersion: 1,
      fields,
    }),
  ).rejects.toThrow(/Trial changed/);
});
it("exports complete immutable fitting evidence and shows attributable Activity without drifting last change on reads", async () => {
  const id = await open(),
    trial = await add(id);
  await saveFitting(f.doctor, await follow(id, trial.id, 1));
  const before = await inPractice(f.doctor.practiceId, (tx) =>
    latestPatientChange(tx, f.doctor.practiceId, f.patientId),
  );
  const record = await inPractice(f.doctor.practiceId, (tx) =>
    fittingRecordTx(tx, f.doctor, f.patientId),
  );
  const e = record.episodes.find((e) => e.id === id)!;
  expect(record.classification).toContain("NOT A FINAL PRESCRIPTION");
  expect(e.events).toHaveLength(3);
  expect(e.events[0].encounterSnapshot.status).toBe("SIGNED");
  await fittingWorkspace(f.doctor, f.patientId);
  expect(
    await inPractice(f.doctor.practiceId, (tx) =>
      latestPatientChange(tx, f.doctor.practiceId, f.patientId),
    ),
  ).toEqual(before);
  const activity = await patientActivity(f.doctor, f.patientId, "changes");
  expect(
    activity.items.some(
      (i) =>
        i.action === "CONTACT_LENS_FITTING_CHANGED" && i.href?.includes("/contact-lenses?episode="),
    ),
  ).toBe(true);
});

it("enforces clinician versus technician authority and exact active trial references in direct writes", async () => {
  const id = await open(),
    trial = await add(id),
    last = await owner.contactLensEvent.findFirstOrThrow({
      where: { episodeId: id },
      orderBy: { version: "desc" },
    });
  const raw = (ctx: typeof f.doctor, kind: string, payload: object) =>
    inPractice(ctx.practiceId, async (tx) => {
      await rxAccess(tx, ctx, "readChart");
      return tx.contactLensEvent.create({
        data: {
          ...last,
          id: randomUUID(),
          operationKey: randomUUID(),
          version: last.version + 1,
          kind,
          payload,
          encounterSnapshot: last.encounterSnapshot!,
          actorId: ctx.userId,
          actorName: ctx.name,
        },
      });
    });
  await expect(
    raw(f.technician, "TRIAL", {
      trialId: trial.id,
      trialVersion: 2,
      fields: { ...fields, sphere: "-2.00" },
    }),
  ).rejects.toThrow();
  await expect(
    raw(f.doctor, "DISPENSE", {
      trialId: trial.id,
      trialVersion: 7,
      dispensedOn: "2026-01-01",
      quantity: 1,
      instructions: "Synthetic invalid reference",
    }),
  ).rejects.toThrow(/current active trial/);
  await expect(
    raw(f.doctor, "TRIAL", {
      trialId: trial.id,
      trialVersion: 2,
      fields: { ...fields, sphere: "invalid" },
    }),
  ).rejects.toThrow();
  expect((await episode(id)).trials[0].version).toBe(1);
});

it("preserves an explicitly opened older visit beyond the recent-visit selector and rejects foreign visit links", async () => {
  const separate = await problemFixture(owner),
    other = await problemFixture(owner);
  await owner.encounter.createMany({
    data: Array.from({ length: 101 }, () => ({
      practiceId: separate.doctor.practiceId,
      patientId: separate.patientId,
      providerId: separate.doctor.userId,
      findings: {},
      template: "CONTACT_LENS",
    })),
  });
  const recent = await fittingWorkspace(separate.doctor, separate.patientId);
  expect(recent.encounters.some((e) => e.id === separate.encounterId)).toBe(false);
  const requested = await fittingWorkspace(
    separate.doctor,
    separate.patientId,
    separate.encounterId,
  );
  expect(requested.encounters[0].id).toBe(separate.encounterId);
  await expect(
    fittingWorkspace(separate.doctor, separate.patientId, other.encounterId),
  ).rejects.toThrow(/Linked visit not found/);
});

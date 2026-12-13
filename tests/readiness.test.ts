import { it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { makeClient } from "../src/lib/client";
import { db, inPractice } from "../src/lib/db";
import type { Context } from "../src/lib/auth";
import { createPatient, startEncounter, signEncounter } from "../src/lib/services";
import { saveWorkTask, workWorkspace, workTaskDetail } from "../src/lib/work/service";
import { patientActivity } from "../src/lib/patient-activity";
import {
  changeReadiness,
  readinessWorkspace,
  readinessSummaries,
} from "../src/lib/readiness/service";
import { blankChecklist, type Checklist } from "../src/lib/readiness/contract";
const suffix = randomUUID(),
  owner = makeClient(process.env.DIRECT_DATABASE_URL);
const base = {
  name: "Synthetic Worker",
  practiceId: `prep-${suffix}`,
  practiceName: "Work Tests",
  address: "Synthetic",
  timezone: "America/Boise",
};
const doctor: Context = {
  ...base,
  userId: `doctor-${suffix}`,
  email: `doctor-${suffix}@example.test`,
  roles: ["OPTOMETRIST", "ADMIN"],
};
const tech: Context = {
  ...base,
  userId: `tech-${suffix}`,
  email: `tech-${suffix}@example.test`,
  roles: ["TECHNICIAN"],
};
const front: Context = {
  ...base,
  userId: `front-${suffix}`,
  email: `front-${suffix}@example.test`,
  roles: ["FRONT_DESK"],
};
const admin: Context = {
  ...base,
  userId: `admin-${suffix}`,
  email: `admin-${suffix}@example.test`,
  roles: ["ADMIN"],
};
const second: Context = {
  ...doctor,
  userId: `second-${suffix}`,
  email: `second-${suffix}@example.test`,
  roles: ["OPTOMETRIST"],
};
const other = { ...doctor, practiceId: `other-${suffix}` };
beforeAll(async () => {
  for (const practiceId of [doctor.practiceId, other.practiceId])
    await owner.practice.create({
      data: { id: practiceId, name: "Synthetic Work", address: "Synthetic" },
    });
  for (const ctx of [doctor, tech, front, admin, second]) {
    await owner.user.create({
      data: { id: ctx.userId, name: ctx.name, email: ctx.email, passwordHash: "unused" },
    });
    await owner.membership.create({
      data: { practiceId: ctx.practiceId, userId: ctx.userId, roles: ctx.roles },
    });
  }
  await owner.membership.create({
    data: { practiceId: other.practiceId, userId: doctor.userId, roles: doctor.roles },
  });
});
afterAll(async () => {
  await owner.$disconnect();
  await db.$disconnect();
});
async function patient(ctx = doctor) {
  return createPatient(ctx, {
    firstName: "Synthetic",
    lastName: randomUUID(),
    dateOfBirth: "1990-01-01",
    phone: "",
    email: "",
    guardian: "",
    insurance: "",
    allergies: "Unknown",
    medications: "Unknown",
    medicalHistory: "",
    ocularHistory: "",
  });
}
async function fixture() {
  const p = await patient(),
    e = await startEncounter(doctor, { patientId: p.id, template: "COMPREHENSIVE" });
  return { p, e };
}
function done(): Checklist {
  return Object.fromEntries(
    Object.keys(blankChecklist()).map((k) => [k, { status: "DONE", note: "" }]),
  ) as Checklist;
}
async function command(id: string, operation = "SAVE", extra = {}) {
  const w = await readinessWorkspace(doctor, id);
  return {
    encounterId: id,
    operation,
    version: w.row?.version || 0,
    operationKey: randomUUID(),
    sourceFingerprint: w.sourceFingerprint,
    reason: "Synthetic reviewed preparation",
    reviewed: false,
    unresolvedAcknowledged: false,
    ...(["SAVE", "SEND"].includes(operation) ? { items: w.items } : {}),
    ...extra,
  };
}
async function send(id: string) {
  await changeReadiness(tech, await command(id, "SEND", { items: done(), reviewed: true }));
}
async function task(patientId: string, encounterId: string) {
  return saveWorkTask(doctor, {
    patientId,
    encounterId,
    visibility: "CLINICAL",
    version: 0,
    operationKey: randomUUID(),
    reason: "Synthetic outstanding work",
    task: {
      title: "Review synthetic preparation",
      note: "Private preparation task",
      assigneeId: doctor.userId,
      dueOn: "2026-11-29",
      status: "OPEN",
      priority: "HIGH",
    },
  });
}
it("starts unassessed without creating preparation rows or clinical values on read", async () => {
  const { e } = await fixture(),
    w = await readinessWorkspace(tech, e.id);
  expect(w.row).toBeNull();
  expect(w.items.identity.status).toBe("PENDING");
  expect(w.eventCount).toBe(0);
  expect(await owner.visitReadiness.count({ where: { encounterId: e.id } })).toBe(0);
});
it("saves and sends explicitly, preserving the sender and untouched chart version", async () => {
  const { e } = await fixture();
  await changeReadiness(tech, await command(e.id, "SAVE", { items: done() }));
  await send(e.id);
  const w = await readinessWorkspace(doctor, e.id);
  expect(w.row?.state).toBe("READY");
  expect(w.row?.sentByName).toBe(tech.name);
  expect(w.sourceChanged).toBe(false);
  expect(w.eventCount).toBe(2);
  expect((await owner.encounter.findUniqueOrThrow({ where: { id: e.id } })).version).toBe(
    e.version,
  );
  expect(
    (
      await inPractice(doctor.practiceId, (tx) => readinessSummaries(tx, doctor.practiceId, [e.id]))
    )[0].label,
  ).toBe("Ready for provider");
});
it("requires identity, reviewed evidence and explicit unresolved acknowledgment with explanations", async () => {
  const { e } = await fixture(),
    pending = blankChecklist();
  await expect(
    changeReadiness(tech, await command(e.id, "SEND", { items: done() })),
  ).rejects.toThrow("Confirm review");
  await expect(
    changeReadiness(
      tech,
      await command(e.id, "SEND", { items: pending, reviewed: true, unresolvedAcknowledged: true }),
    ),
  ).rejects.toThrow("identity");
  pending.identity.status = "DONE";
  await expect(
    changeReadiness(tech, await command(e.id, "SEND", { items: pending, reviewed: true })),
  ).rejects.toThrow("acknowledge");
  pending.measurements = { status: "DEFERRED", note: "" };
  await expect(
    changeReadiness(
      tech,
      await command(e.id, "SEND", { items: pending, reviewed: true, unresolvedAcknowledged: true }),
    ),
  ).rejects.toThrow("Explain");
  pending.measurements.note = "Provider to complete synthetic measurement";
  await changeReadiness(
    tech,
    await command(e.id, "SEND", { items: pending, reviewed: true, unresolvedAcknowledged: true }),
  );
  const w = await readinessWorkspace(doctor, e.id);
  expect(w.unresolved).toHaveLength(3);
  expect(JSON.stringify(w.events[0].snapshot)).toContain("Provider to complete");
  await expect(
    changeReadiness(doctor, await command(e.id, "ACCEPT", { reviewed: true })),
  ).rejects.toThrow("acknowledge");
  await changeReadiness(
    doctor,
    await command(e.id, "ACCEPT", { reviewed: true, unresolvedAcknowledged: true }),
  );
  expect((await readinessWorkspace(doctor, e.id)).row?.state).toBe("ACCEPTED");
});
it("keeps clinical preparation private and limits acceptance and return to the assigned optometrist", async () => {
  const { e } = await fixture();
  await send(e.id);
  for (const ctx of [front, admin]) {
    await expect(readinessWorkspace(ctx, e.id)).rejects.toThrow("role");
    await expect(changeReadiness(ctx, await command(e.id))).rejects.toThrow("role");
  }
  for (const ctx of [tech, second])
    await expect(
      changeReadiness(ctx, await command(e.id, "ACCEPT", { reviewed: true })),
    ).rejects.toThrow("assigned optometrist");
  await changeReadiness(doctor, await command(e.id, "ACCEPT", { reviewed: true }));
  await expect(changeReadiness(tech, await command(e.id, "SAVE"))).rejects.toThrow(
    "provider accepted",
  );
  await expect(changeReadiness(tech, await command(e.id, "RETURN"))).rejects.toThrow(
    "assigned optometrist",
  );
  await changeReadiness(doctor, await command(e.id, "RETURN"));
  expect((await readinessWorkspace(doctor, e.id)).row?.state).toBe("PREPARING");
});
it("protects unchanged retries and stale competing preparation updates", async () => {
  const { e } = await fixture(),
    d = await command(e.id, "SEND", { items: done(), reviewed: true });
  await Promise.all([changeReadiness(tech, d), changeReadiness(tech, d)]);
  expect((await readinessWorkspace(doctor, e.id)).eventCount).toBe(1);
  await expect(changeReadiness(tech, { ...d, reason: "Changed request" })).rejects.toThrow(
    "different details",
  );
  const a = await command(e.id, "SAVE"),
    b = { ...a, operationKey: randomUUID() };
  const results = await Promise.allSettled([changeReadiness(tech, a), changeReadiness(tech, b)]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
});
it("rejects stale chart/history/identity sources and requires a renewed handoff", async () => {
  for (const kind of ["chart", "history", "identity"]) {
    const { p, e } = await fixture();
    await send(e.id);
    const accept = await command(e.id, "ACCEPT", { reviewed: true });
    if (kind === "chart")
      await owner.encounter.update({ where: { id: e.id }, data: { version: { increment: 1 } } });
    else
      await owner.patient.update({
        where: { id: p.id },
        data:
          kind === "history"
            ? { historyVersion: { increment: 1 } }
            : { demographicsVersion: { increment: 1 } },
      });
    await expect(changeReadiness(doctor, accept)).rejects.toThrow("changed");
    const w = await readinessWorkspace(doctor, e.id);
    expect(w.sourceChanged).toBe(true);
    await expect(
      changeReadiness(doctor, await command(e.id, "ACCEPT", { reviewed: true })),
    ).rejects.toThrow("rechecking");
    await send(e.id);
    expect((await readinessWorkspace(doctor, e.id)).sourceChanged).toBe(false);
  }
});
it("retains open clinical tasks, detects linked-work changes and does not complete them on acceptance", async () => {
  const { p, e } = await fixture();
  await send(e.id);
  const t = await task(p.id, e.id);
  const w = await readinessWorkspace(doctor, e.id);
  expect(w.sourceChanged).toBe(true);
  expect(w.tasks[0].id).toBe(t.id);
  await expect(send(e.id)).rejects.toThrow("acknowledge");
  await changeReadiness(
    tech,
    await command(e.id, "SEND", { items: done(), reviewed: true, unresolvedAcknowledged: true }),
  );
  await changeReadiness(
    doctor,
    await command(e.id, "ACCEPT", { reviewed: true, unresolvedAcknowledged: true }),
  );
  expect((await workTaskDetail(doctor, t.id)).task.status).toBe("OPEN");
});
it("withdraws waiting handoffs and records unavailable providers and revoked actors", async () => {
  const { e } = await fixture();
  await send(e.id);
  await changeReadiness(tech, await command(e.id, "WITHDRAW"));
  expect((await readinessWorkspace(doctor, e.id)).row?.state).toBe("PREPARING");
  await send(e.id);
  const accept = await command(e.id, "ACCEPT", { reviewed: true });
  await owner.membership.update({
    where: { userId_practiceId: { userId: doctor.userId, practiceId: doctor.practiceId } },
    data: { active: false },
  });
  try {
    const w = await readinessWorkspace(tech, e.id);
    expect(w.providerAvailable).toBe(false);
    expect(
      (
        await inPractice(tech.practiceId, (tx) => readinessSummaries(tx, tech.practiceId, [e.id]))
      )[0].label,
    ).toBe("Needs recheck");
    await expect(changeReadiness(doctor, accept)).rejects.toThrow("access changed");
  } finally {
    await owner.membership.update({
      where: { userId_practiceId: { userId: doctor.userId, practiceId: doctor.practiceId } },
      data: { active: true },
    });
  }
});
it("enforces tenant/portal isolation, immutable source/history and linked patient activity", async () => {
  const { p, e } = await fixture();
  await send(e.id);
  const w = await readinessWorkspace(doctor, e.id);
  await expect(readinessWorkspace(other, e.id)).rejects.toThrow("not found");
  expect(await inPractice(other.practiceId, (tx) => tx.visitReadiness.findMany())).toEqual([]);
  expect(
    await inPractice(doctor.practiceId, async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.portal_patient_id',${p.id},true)`;
      return tx.visitReadiness.findMany();
    }),
  ).toEqual([]);
  await expect(
    owner.readinessEvent.update({
      where: { id: w.events[0].id },
      data: { reason: "Alter source" },
    }),
  ).rejects.toThrow();
  const row = await owner.visitReadiness.findFirstOrThrow({ where: { encounterId: e.id } });
  await expect(
    owner.visitReadiness.update({
      where: { id: row.id },
      data: { encounterId: "foreign", version: { increment: 1 } },
    }),
  ).rejects.toThrow("immutable");
  expect(
    (await patientActivity(doctor, p.id)).items.some(
      (a) => a.action === "READINESS_SEND" && a.href === `/encounters/${e.id}/readiness`,
    ),
  ).toBe(true);
});
it("serializes signing against handoff and preserves preparation in the signed snapshot", async () => {
  const { e } = await fixture();
  await owner.encounter.update({
    where: { id: e.id },
    data: {
      findings: {
        complaint: "Synthetic complaint",
        assessment: "Synthetic assessment",
        plan: "Synthetic follow-up",
      },
    },
  });
  await send(e.id);
  const result = await Promise.allSettled([
    changeReadiness(doctor, await command(e.id, "ACCEPT", { reviewed: true })),
    signEncounter(doctor, e.id, e.version),
  ]);
  expect(result[1].status).toBe("fulfilled");
  const signed = await owner.encounter.findUniqueOrThrow({ where: { id: e.id } });
  expect(signed.status).toBe("SIGNED");
  expect(JSON.stringify(signed.signedSnapshot)).toContain("preparationHandoff");
  await expect(changeReadiness(tech, await command(e.id, "SAVE"))).rejects.toThrow("read-only");
});
it("blocks cancelled-appointment handoffs and exposes a needs-recheck summary", async () => {
  const p = await patient(),
    location = await owner.location.create({
      data: {
        practiceId: doctor.practiceId,
        name: "Synthetic readiness room",
        address: "Synthetic",
      },
    });
  const appointment = await owner.appointment.create({
    data: {
      practiceId: doctor.practiceId,
      patientId: p.id,
      providerId: doctor.userId,
      locationId: location.id,
      startsAt: new Date("2026-11-29T15:00:00Z"),
      endsAt: new Date("2026-11-29T15:30:00Z"),
      reason: "Synthetic readiness appointment",
    },
  });
  const e = await startEncounter(doctor, {
    patientId: p.id,
    appointmentId: appointment.id,
    template: "COMPREHENSIVE",
  });
  await send(e.id);
  await owner.appointment.update({ where: { id: appointment.id }, data: { status: "CANCELLED" } });
  expect((await readinessWorkspace(doctor, e.id)).sourceChanged).toBe(true);
  expect(
    (
      await inPractice(doctor.practiceId, (tx) => readinessSummaries(tx, doctor.practiceId, [e.id]))
    )[0].label,
  ).toBe("Needs recheck");
  await expect(
    changeReadiness(doctor, await command(e.id, "ACCEPT", { reviewed: true })),
  ).rejects.toThrow();
  await expect(
    changeReadiness(tech, await command(e.id, "SEND", { items: done(), reviewed: true })),
  ).rejects.toThrow("cancelled");
  expect(
    (await owner.appointment.findUniqueOrThrow({ where: { id: appointment.id } })).status,
  ).toBe("CANCELLED");
});
it("paginates immutable preparation history without losing earlier events", async () => {
  const { e } = await fixture();
  for (let i = 0; i < 22; i++)
    await changeReadiness(tech, await command(e.id, "SAVE", { reason: `Synthetic review ${i}` }));
  const a = await readinessWorkspace(doctor, e.id),
    b = await readinessWorkspace(doctor, e.id, 2);
  expect(a.eventCount).toBe(22);
  expect(a.events).toHaveLength(20);
  expect(b.events).toHaveLength(2);
  expect(new Set([...a.events, ...b.events].map((e) => e.id)).size).toBe(22);
});

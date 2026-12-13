import { clinicalVisitAt } from "./demo/clinical-date";
import { prescriptionStates } from "./prescriptions/lifecycle";
import { historyUpdateStamps, latestPatientChange } from "./patient-activity";
import { audit, authorize, type Context } from "./auth";
import { db, inPractice } from "./db";

export async function patientChart(ctx: Context, id: string) {
  await authorize(ctx, "readChart");
  return inPractice(ctx.practiceId, async (tx) => {
    const patient = await tx.patient.findFirst({
      where: { id, practiceId: ctx.practiceId },
      include: {
        demographicsRevisions: { orderBy: { version: "desc" }, take: 20 },
        historyRevisions: { orderBy: { version: "desc" }, take: 50 },
        encounters: { orderBy: { createdAt: "desc" } },
        prescriptions: { include: { release: true }, orderBy: { issuedAt: "desc" } },
        documents: { orderBy: { createdAt: "desc" } },
      },
    });
    if (patient) await audit(tx, ctx, "CHART_VIEWED", "Patient", id);
    if (!patient) return null;
    const historyUpdates = await historyUpdateStamps(tx, ctx.practiceId, id);
    const lastChange = await latestPatientChange(tx, ctx.practiceId, id);
    patient.encounters.sort((a, b) => clinicalVisitAt(b).localeCompare(clinicalVisitAt(a)));
    const states = await prescriptionStates(tx, ctx, patient.prescriptions);
    return {
      ...patient,
      prescriptions: patient.prescriptions.map((rx) => ({ ...rx, state: states[rx.id] })),
      historyUpdates,
      lastChange,
    };
  });
}
export async function encounterChart(ctx: Context, id: string) {
  await authorize(ctx, "readChart");
  return inPractice(ctx.practiceId, async (tx) => {
    const encounter = await tx.encounter.findFirst({
      where: { id, practiceId: ctx.practiceId },
      include: {
        patient: true,
        addenda: { orderBy: { createdAt: "asc" } },
        refractions: { orderBy: { recordedAt: "asc" } },
      },
    });
    if (!encounter) return null;
    const candidates = await tx.encounter.findMany({
      where: { practiceId: ctx.practiceId, patientId: encounter.patientId, status: "SIGNED" },
      take: 501,
    });
    if (candidates.length > 500)
      throw new Error("Clinical timeline exceeds its 500-visit review limit.");
    const previous =
      candidates
        .filter((e) => clinicalVisitAt(e) < clinicalVisitAt(encounter))
        .sort((a, b) => clinicalVisitAt(b).localeCompare(clinicalVisitAt(a)))[0] || null;
    await audit(tx, ctx, "ENCOUNTER_VIEWED", "Encounter", id);
    const lastChange = await tx.auditEvent.findFirst({
      where: {
        practiceId: ctx.practiceId,
        entityType: "Encounter",
        entityId: id,
        action: {
          in: ["ENCOUNTER_STARTED", "ENCOUNTER_SAVED", "ENCOUNTER_SIGNED", "ADDENDUM_ADDED"],
        },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    return { encounter, previous, lastChange };
  });
}
export async function schedulingOptions(ctx: Context) {
  const [patients, locations, memberships] = await Promise.all([
    inPractice(ctx.practiceId, (tx) =>
      tx.patient.findMany({
        where: { practiceId: ctx.practiceId },
        select: { id: true, firstName: true, lastName: true, mrn: true },
        orderBy: { lastName: "asc" },
        take: 500,
      }),
    ),
    inPractice(ctx.practiceId, (tx) =>
      tx.location.findMany({ where: { practiceId: ctx.practiceId } }),
    ),
    db.membership.findMany({
      where: {
        practiceId: ctx.practiceId,
        active: true,
        roles: { has: "OPTOMETRIST" },
        user: { active: true },
      },
      include: { user: { select: { id: true, name: true } } },
    }),
  ]);
  return { patients, locations, providers: memberships.map((m) => m.user) };
}

import { randomUUID } from "node:crypto";
import type { PrismaClient, Prisma } from "@prisma/client";
import { fromZonedTime } from "date-fns-tz";
import { shiftDay } from "../../src/lib/scheduling/calendar";
type Ctx = { practiceId: string; userId: string; name: string; timezone: string };
export const at = (day: string, hour = 12, timezone = "America/Boise") =>
  fromZonedTime(`${day}T${String(hour).padStart(2, "0")}:00:00`, timezone);
export async function financialFixture(owner: PrismaClient, ctx: Ctx, day = "2026-06-15") {
  const p = await owner.patient.create({
      data: {
        practiceId: ctx.practiceId,
        mrn: "FIN-" + randomUUID(),
        firstName: "Synthetic",
        lastName: "Private financial fixture",
        dateOfBirth: new Date("1990-01-01"),
      },
    }),
    patientLine = randomUUID(),
    insuranceLine = randomUUID();
  const issued = at(shiftDay(day, -45));
  const lines = [
    { id: patientLine, responsibility: "PATIENT", amountMinor: 10000 },
    { id: insuranceLine, responsibility: "INSURANCE_PENDING", amountMinor: 20000 },
  ].map((l) => ({
    ...l,
    serviceId: "synthetic-report-service",
    serviceDate: shiftDay(day, -45),
    providerId: ctx.userId,
    providerName: ctx.name,
    units: 1,
    procedureCode: "",
    modifiers: "",
    serviceCode: "SYNTHETIC",
    description: "Synthetic report charge",
    serviceVersion: 1,
    feeRateId: "synthetic-report-rate",
    unitPriceMinor: l.amountMinor,
  }));
  const data = {
    currency: "USD",
    feeScheduleId: "synthetic",
    feeScheduleName: "Synthetic financial fixture",
    lines,
    notes: "",
    responsibilityNote: "Synthetic recorded responsibility",
    source: null,
  };
  const invoice = await owner.billingInvoice.create({
    data: {
      practiceId: ctx.practiceId,
      patientId: p.id,
      createKey: randomUUID(),
      number: "FIN-" + randomUUID(),
      status: "ISSUED",
      issuedAt: issued,
      totalMinor: 30000,
      data,
      issuedSnapshot: {
        number: "Synthetic invoice",
        patient: {
          firstName: p.firstName,
          lastName: p.lastName,
          mrn: p.mrn,
          dateOfBirth: "1990-01-01",
        },
        practice: { name: "Synthetic financial clinic", address: "Synthetic" },
        data,
        totalMinor: 30000,
        patientMinor: 10000,
        insuranceMinor: 20000,
        issuedBy: ctx.name,
        issuedAt: issued.toISOString(),
        reviewedBy: ctx.name,
        reviewedAt: issued.toISOString(),
      },
    },
  });
  return { ctx, day, patientId: p.id, invoiceId: invoice.id, patientLine, insuranceLine };
}
export type FinancialFixture = Awaited<ReturnType<typeof financialFixture>>;
export async function operation(
  owner: PrismaClient,
  f: FinancialFixture,
  when: Date,
  kind = "REPORT_FIXTURE",
) {
  return owner.billingOperation.create({
    data: {
      practiceId: f.ctx.practiceId,
      patientId: f.patientId,
      operationKey: randomUUID(),
      kind,
      fingerprint: randomUUID(),
      result: {},
      actorId: f.ctx.userId,
      actorName: f.ctx.name,
      createdAt: when,
    },
  });
}
export async function entry(
  owner: PrismaClient,
  f: FinancialFixture,
  when: Date,
  kind: string,
  amountMinor: number,
  extra: Record<string, unknown> = {},
) {
  const op = await operation(owner, f, when, kind);
  return owner.billingEntry.create({
    data: {
      practiceId: f.ctx.practiceId,
      patientId: f.patientId,
      operationId: op.id,
      kind,
      amountMinor,
      description: "Private financial description",
      actorId: f.ctx.userId,
      actorName: f.ctx.name,
      createdAt: when,
      ...extra,
    },
  });
}
export async function charges(
  owner: PrismaClient,
  f: FinancialFixture,
  when = at(shiftDay(f.day, -45)),
) {
  const p = await entry(owner, f, when, "CHARGE", 10000, {
      invoiceId: f.invoiceId,
      lineId: f.patientLine,
      responsibility: "PATIENT",
    }),
    i = await entry(owner, f, when, "CHARGE", 20000, {
      invoiceId: f.invoiceId,
      lineId: f.insuranceLine,
      responsibility: "INSURANCE_PENDING",
    });
  return { p, i };
}
export async function allocate(
  owner: PrismaClient,
  f: FinancialFixture,
  paymentId: string,
  amountMinor: number,
  when: Date,
  reversesId?: string,
) {
  const op = await operation(owner, f, when, "ALLOCATE");
  return owner.billingAllocation.create({
    data: {
      practiceId: f.ctx.practiceId,
      patientId: f.patientId,
      operationId: op.id,
      invoiceId: f.invoiceId,
      sourceEntryId: paymentId,
      amountMinor,
      reversesId: reversesId || null,
      reason: "Private allocation note",
      actorId: f.ctx.userId,
      actorName: f.ctx.name,
      createdAt: when,
    },
  });
}
export async function remittancePosting(owner: PrismaClient, f: FinancialFixture, when: Date) {
  const scope = { practiceId: f.ctx.practiceId, patientId: f.patientId },
    actor = { actorId: f.ctx.userId, actorName: f.ctx.name };
  const claim = await owner.claim.create({
      data: { ...scope, invoiceId: f.invoiceId, data: {}, status: "ACCEPTED" },
    }),
    sub = await owner.claimSubmission.create({
      data: {
        ...scope,
        claimId: claim.id,
        sequence: 1,
        idempotencyKey: randomUUID(),
        fingerprint: randomUUID(),
        adapterId: "local-claims-v1",
        environment: "SANDBOX",
        scenario: "ACCEPTED",
        snapshot: {},
        status: "DONE",
        ...actor,
      },
    }),
    remit = await owner.remittance.create({
      data: {
        ...scope,
        invoiceId: f.invoiceId,
        claimId: claim.id,
        submissionId: sub.id,
        adapterId: "local-remittances-v1",
        environment: "SANDBOX",
        scenario: "SETTLED",
        rawPayload: "Synthetic report provenance",
        sha256: randomUUID(),
        semanticFingerprint: randomUUID(),
        matched: true,
        exceptionReason: "",
        status: "POSTED",
        ...actor,
      },
    }),
    op = await operation(owner, f, when, "REMITTANCE_POST");
  return owner.remittancePosting.create({
    data: {
      id: op.id,
      ...scope,
      invoiceId: f.invoiceId,
      remittanceId: remit.id,
      operationId: op.id,
      direction: "POST",
      data: { environment: "SANDBOX", reference: "Synthetic remittance" },
      ...actor,
      createdAt: when,
    },
  });
}
export async function control(
  owner: PrismaClient,
  f: FinancialFixture,
  when: Date,
  kind = "DISPUTE",
  dueOn = f.day,
  installmentMinor: number | null = null,
) {
  const row = await owner.collectionTask.create({
    data: {
      practiceId: f.ctx.practiceId,
      patientId: f.patientId,
      invoiceId: f.invoiceId,
      kind,
      status: "OPEN",
      title: "Synthetic collection control",
      note: "Private collection note",
      dueOn,
      installmentMinor,
      termsEffectiveAt: when,
      actorId: f.ctx.userId,
      actorName: f.ctx.name,
      createdAt: when,
    },
  });
  await owner.collectionEvent.create({
    data: {
      practiceId: f.ctx.practiceId,
      patientId: f.patientId,
      taskId: row.id,
      kind: "TASK_CREATED",
      data: { before: {}, after: JSON.parse(JSON.stringify(row)) as Prisma.InputJsonValue },
      actorId: f.ctx.userId,
      actorName: f.ctx.name,
      createdAt: when,
    },
  });
  return row;
}
export async function scenario(owner: PrismaClient, ctx: Ctx, day = "2026-06-15") {
  const f = await financialFixture(owner, ctx, day);
  await charges(owner, f);
  const manual = await entry(owner, f, at(shiftDay(day, -1)), "PAYMENT", -4000, {
    method: "CASH",
    receiptNumber: "MAN-" + randomUUID(),
  });
  await allocate(owner, f, manual.id, 3000, at(shiftDay(day, -1), 13));
  const portal = await entry(owner, f, at(day, 8), "PAYMENT", -2000, {
    method: "PORTAL_SANDBOX",
    receiptSnapshot: { environment: "SANDBOX" },
    receiptNumber: "SIM-" + randomUUID(),
  });
  await allocate(owner, f, portal.id, 2000, at(day, 9));
  await entry(owner, f, at(day, 10), "ADJUSTMENT", -1000, {
    invoiceId: f.invoiceId,
    responsibility: "PATIENT",
  });
  const posting = await remittancePosting(owner, f, at(day, 11));
  const payer = await entry(owner, f, at(day, 11), "INSURANCE_PAYMENT", -8000, {
    invoiceId: f.invoiceId,
    lineId: f.insuranceLine,
    responsibility: "INSURANCE_PENDING",
    method: "SANDBOX_REMITTANCE",
    remittancePostingId: posting.id,
  });
  const insAdj = await entry(owner, f, at(day, 11), "INSURANCE_ADJUSTMENT", -2000, {
    invoiceId: f.invoiceId,
    lineId: f.insuranceLine,
    responsibility: "INSURANCE_PENDING",
    method: "SANDBOX_REMITTANCE",
    remittancePostingId: posting.id,
  });
  const out = await entry(owner, f, at(day, 11), "RESPONSIBILITY_TRANSFER", -4000, {
      invoiceId: f.invoiceId,
      lineId: f.insuranceLine,
      responsibility: "INSURANCE_PENDING",
      remittancePostingId: posting.id,
    }),
    into = await entry(owner, f, at(day, 11), "RESPONSIBILITY_TRANSFER", 4000, {
      invoiceId: f.invoiceId,
      lineId: f.insuranceLine,
      responsibility: "PATIENT",
      remittancePostingId: posting.id,
    });
  const task = await control(owner, f, at(day, 15));
  return { ...f, manual, portal, payer, insAdj, out, into, posting, task };
}

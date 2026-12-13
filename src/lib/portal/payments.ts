import { randomBytes, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { inPractice, type Tx } from "../db";
import { financial, patientLock, nextNumber } from "../billing/service";
import { accountSource } from "../collections/service";
import { sumMoney, money } from "../billing/contract";
import { textPdf } from "../pdf";
import { inPortal, portalEvent, type PortalContext } from "./auth";
import { callbackSchema, type PaymentCallback, type PaymentPlan } from "./contract";
import { asJson, hash } from "./service";
const globals = globalThis as unknown as { portalSimulatorSecret?: string };
function localSecret() {
  return (
    process.env.PORTAL_PAYMENT_WEBHOOK_SECRET ||
    (globals.portalSimulatorSecret ??= randomBytes(32).toString("hex"))
  );
}
export function signPaymentEvent(payload: PaymentCallback, secret = localSecret()) {
  const raw = JSON.stringify(payload),
    timestamp = String(Math.floor(Date.now() / 1000));
  return {
    raw,
    timestamp,
    signature: createHmac("sha256", secret).update(`${timestamp}.${raw}`).digest("hex"),
  };
}
export function verifyPaymentEvent(
  raw: string,
  timestamp: string,
  signature: string,
  secret: string,
) {
  if (
    Buffer.byteLength(raw) > 16384 ||
    !/^\d{10}$/.test(timestamp) ||
    Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 ||
    !/^[a-f0-9]{64}$/.test(signature)
  )
    throw new Error("Payment callback could not be verified.");
  const expected = createHmac("sha256", secret).update(`${timestamp}.${raw}`).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, "hex")))
    throw new Error("Payment callback could not be verified.");
  return callbackSchema.parse(JSON.parse(raw));
}
async function recordEvent(
  tx: Tx,
  i: { id: string; practiceId: string; patientId: string },
  e: PaymentCallback,
  outcome: string,
) {
  const old = await tx.portalPaymentEvent.findUnique({
    where: { practiceId_eventId: { practiceId: i.practiceId, eventId: e.eventId } },
  });
  if (!old)
    await tx.portalPaymentEvent.create({
      data: {
        practiceId: i.practiceId,
        patientId: i.patientId,
        intentId: i.id,
        eventId: e.eventId,
        fingerprint: hash(e),
        payload: asJson(e),
        outcome,
      },
    });
}
// A late conflicting result can arrive after a newer attempt was created.
// Keep the single review slot on that newer attempt and preserve the original result as evidence.
async function requireReview(
  tx: Tx,
  i: { id: string; practiceId: string; patientId: string },
  reason: string,
) {
  const other = await tx.portalPaymentIntent.findFirst({
    where: {
      practiceId: i.practiceId,
      patientId: i.patientId,
      id: { not: i.id },
      status: { in: ["CREATED", "UNKNOWN", "REQUIRES_REVIEW"] },
    },
  });
  await tx.portalPaymentIntent.update({
    where: { id: other?.id || i.id },
    data: {
      status: "REQUIRES_REVIEW",
      reason: other ? `${reason} Related earlier attempt: ${i.id}` : reason,
    },
  });
}
export async function receivePaymentEvent(
  raw: string,
  timestamp: string,
  signature: string,
  secret = localSecret(),
) {
  const e = verifyPaymentEvent(raw, timestamp, signature, secret);
  const prepared = await inPractice(e.practiceId, async (tx) => {
    const initial = await tx.portalPaymentIntent.findFirst({
      where: { id: e.intentId, practiceId: e.practiceId },
    });
    if (!initial) throw new Error("Payment intent not found.");
    await patientLock(tx, { practiceId: e.practiceId }, initial.patientId);
    const i = await tx.portalPaymentIntent.findUniqueOrThrow({ where: { id: initial.id } }),
      existing = await tx.portalPaymentEvent.findUnique({
        where: { practiceId_eventId: { practiceId: e.practiceId, eventId: e.eventId } },
      });
    if (existing) {
      if (existing.fingerprint !== hash(e)) {
        await requireReview(tx, i, "Conflicting signed callback reference; staff review required.");
        await portalEvent(
          tx,
          { practiceId: i.practiceId, patientId: i.patientId },
          "CALLBACK_CONFLICT",
          { intentId: i.id, payload: e },
          "portal-payment-adapter",
          "Sandbox payment adapter",
        );
      }
      return null;
    }
    const mismatch = i.amountMinor !== e.amountMinor || i.currency !== e.currency;
    if (mismatch || !["CREATED", "UNKNOWN"].includes(i.status)) {
      if (i.status === "SUCCEEDED" && e.outcome === "SUCCEEDED" && !mismatch) {
        await recordEvent(tx, i, e, "REPLAY");
        return null;
      }
      await requireReview(
        tx,
        i,
        "The signed payment result needs staff review. Do not start another payment.",
      );
      await recordEvent(tx, i, e, mismatch ? "MISMATCH" : "CONFLICT");
      return null;
    }
    if (e.outcome === "DECLINED") {
      await tx.portalPaymentIntent.update({
        where: { id: i.id },
        data: {
          status: "FAILED",
          reason: "The local simulator declined this payment. No ledger payment was posted.",
        },
      });
      await recordEvent(tx, i, e, "DECLINED");
      return null;
    }
    const practice = await tx.practice.findUniqueOrThrow({ where: { id: i.practiceId } });
    return { i, practice };
  });
  if (!prepared) return;
  const { i, practice } = prepared,
    scope = {
      practiceId: i.practiceId,
      userId: `portal:${i.accessId}`,
      name: "Patient portal payment",
    };
  try {
    await financial(
      scope,
      "PORTAL_PAYMENT",
      { patientId: i.patientId, accountVersion: i.accountVersion, operationKey: i.id },
      async (tx, p, opId) => {
        const current = await tx.portalPaymentIntent.findUniqueOrThrow({ where: { id: i.id } });
        if (!["CREATED", "UNKNOWN"].includes(current.status))
          throw new Error("This payment is no longer pending.");
        const s = await accountSource(
            tx,
            { practiceId: i.practiceId, timezone: practice.timezone },
            p,
          ),
          plan = current.plan as unknown as PaymentPlan;
        if (
          s.sourceFingerprint !== current.sourceFingerprint ||
          current.amountMinor > s.summary.requestedMinor ||
          sumMoney(plan.map((a) => a.amountMinor)) !== current.amountMinor ||
          plan.some(
            (a) =>
              a.amountMinor <= 0 ||
              a.amountMinor >
                (s.summary.balances.find((b) => b.invoiceId === a.invoiceId)?.eligibleMinor || 0),
          )
        )
          throw new Error("The payment amount or account source changed.");
        const receiptNumber = await nextNumber(tx, scope, "receipt"),
          at = new Date().toISOString(),
          snapshot = {
            receiptNumber,
            environment: "SANDBOX",
            patient: { firstName: p.firstName, lastName: p.lastName, mrn: p.mrn },
            amountMinor: current.amountMinor,
            method: "PORTAL_SANDBOX",
            reference: e.reference,
            applied: plan,
            recordedAt: at,
          };
        const pdf = await textPdf(practice.name, practice.address, [
          ["Sandbox payment receipt", `${receiptNumber} | ${p.firstName} ${p.lastName} | ${p.mrn}`],
          ["Recorded amount", money(current.amountMinor)],
          ["Recorded at", at],
          ["Reference", e.reference],
          [
            "Applied to patient balances",
            plan
              .map(
                (a) =>
                  `${s.account.invoices.find((n) => n.id === a.invoiceId)?.number} | ${money(a.amountMinor)}`,
              )
              .join("\n"),
          ],
          [
            "Simulation",
            "Local payment simulation only. No card details were requested and no real funds were collected.",
          ],
        ]);
        await tx.billingEntry.create({
          data: {
            id: opId,
            practiceId: i.practiceId,
            patientId: p.id,
            operationId: opId,
            kind: "PAYMENT",
            amountMinor: -current.amountMinor,
            description: "SANDBOX patient portal payment",
            method: "PORTAL_SANDBOX",
            reference: e.reference,
            receiptNumber,
            receiptSnapshot: asJson(snapshot),
            pdfBytes: pdf,
            actorId: scope.userId,
            actorName: `${p.firstName} ${p.lastName} · portal`,
          },
        });
        for (const a of plan)
          await tx.billingAllocation.create({
            data: {
              practiceId: i.practiceId,
              patientId: p.id,
              operationId: opId,
              invoiceId: a.invoiceId,
              sourceEntryId: opId,
              amountMinor: a.amountMinor,
              reason: "Applied from the local patient portal payment simulation",
              actorId: scope.userId,
              actorName: `${p.firstName} ${p.lastName} · portal`,
            },
          });
        await tx.portalPaymentIntent.update({
          where: { id: i.id },
          data: { status: "SUCCEEDED", receiptEntryId: opId, reason: null },
        });
        await recordEvent(tx, i, e, "POSTED");
        await portalEvent(
          tx,
          { practiceId: i.practiceId, patientId: p.id },
          "PAYMENT_POSTED",
          { intentId: i.id, receiptEntryId: opId, amountMinor: current.amountMinor },
          scope.userId,
          scope.name,
        );
      },
    );
  } catch {
    await inPractice(i.practiceId, async (tx) => {
      await patientLock(tx, scope, i.patientId);
      const current = await tx.portalPaymentIntent.findUniqueOrThrow({ where: { id: i.id } });
      if (current.status !== "SUCCEEDED")
        await requireReview(
          tx,
          i,
          "Your account changed or the result could not be safely posted. Please contact the practice before another payment.",
        );
      await recordEvent(tx, i, e, current.status === "SUCCEEDED" ? "REPLAY" : "REQUIRES_REVIEW");
    });
  }
}
export async function simulatePortalPayment(ctx: PortalContext, input: unknown) {
  const d = z
    .strictObject({
      intentId: z.uuid(),
      operationKey: z.uuid().optional(),
      scenario: z.enum(["SUCCEEDED", "DECLINED", "TIMEOUT", "MISMATCH", "INVALID_SIGNATURE"]),
      lookup: z.boolean(),
    })
    .parse(input);
  const intent = await inPortal(ctx, async (tx, p) => {
    const i = await tx.portalPaymentIntent.findFirst({
      where: { id: d.intentId, practiceId: ctx.practiceId, patientId: p.id },
    });
    if (!i) throw new Error("Payment not found.");
    if (i.status === "SUCCEEDED") return null;
    if (d.lookup ? i.status !== "UNKNOWN" : i.status !== "CREATED")
      throw new Error("Check the original uncertain payment, or contact the practice for review.");
    if (!d.lookup && d.scenario === "TIMEOUT") {
      await tx.portalPaymentIntent.update({
        where: { id: i.id },
        data: {
          status: "UNKNOWN",
          reason:
            "Local transmission outcome is uncertain. Check this original payment before starting another.",
        },
      });
      await portalEvent(
        tx,
        { practiceId: ctx.practiceId, patientId: p.id },
        "PAYMENT_UNCERTAIN",
        { intentId: i.id },
        `portal:${ctx.accessId}`,
        ctx.name,
      );
      return null;
    }
    return i;
  });
  if (!intent) return;
  const payload: PaymentCallback = {
      schemaVersion: 1,
      environment: "SANDBOX",
      practiceId: ctx.practiceId,
      intentId: intent.id,
      eventId: `sim-${intent.id}-${d.scenario === "MISMATCH" && !d.lookup ? "mismatch" : "result"}`,
      amountMinor: intent.amountMinor + (!d.lookup && d.scenario === "MISMATCH" ? 1 : 0),
      currency: "USD",
      outcome: !d.lookup && d.scenario === "DECLINED" ? "DECLINED" : "SUCCEEDED",
      reference: `SIM-PAY-${intent.id}`,
    },
    wire = signPaymentEvent(payload);
  await receivePaymentEvent(
    wire.raw,
    wire.timestamp,
    !d.lookup && d.scenario === "INVALID_SIGNATURE" ? "0".repeat(64) : wire.signature,
  );
}

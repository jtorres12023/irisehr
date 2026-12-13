import type { Catalog } from "../../src/lib/demo/catalog";
import type { Tx } from "../../src/lib/db";
import type { Context } from "../../src/lib/auth";
import type { PortalContext } from "../../src/lib/portal/auth";
import type { FoundationBundle } from "../../src/lib/demo/foundation-plan";
import { stableUuid } from "../../src/lib/demo/foundation";
import { todayKey } from "../../src/lib/format";
import { localInstant, shiftDay } from "../../src/lib/scheduling/calendar";
import * as billing from "../../src/lib/billing/service";
import { blankPolicy } from "../../src/lib/insurance/contract";
import { saveInsurancePolicyTx, recordInsuranceStatusTx } from "../../src/lib/insurance/service";
import { requestEligibilityTx, reviewEligibilityTx } from "../../src/lib/eligibility/service";
import { simulatorId } from "../../src/lib/eligibility/contract";
import * as claims from "../../src/lib/claims/service";
import { adapterId as claimAdapterId, type ClaimData } from "../../src/lib/claims/contract";
import * as remit from "../../src/lib/remittances/service";
import { remittanceAdapterId } from "../../src/lib/remittances/contract";
import { saveOpticalQuoteTx, actOpticalTx, opticalSource } from "../../src/lib/optical/service";
import {
  postStockOperation,
  stockOperationSource,
} from "../../src/lib/inventory/operations-service";
import {
  saveCollectionTaskTx,
  createStatementTx,
  accountSource,
} from "../../src/lib/collections/service";
import { saveWorkTaskTx } from "../../src/lib/work/service";
import {
  requestTimeCorrectionTx,
  decideTimeCorrectionTx,
  createTimeSheetTx,
  changeTimeSheetTx,
} from "../../src/lib/time-clock/review-service";
import { saveOvertimePolicyTx } from "../../src/lib/time-clock/overtime-service";
import {
  adoptPayCategoriesTx,
  saveHolidayTx,
  requestPayEntryTx,
  decidePayEntryTx,
} from "../../src/lib/time-clock/pay-service";
import { captureTimeExportTx } from "../../src/lib/time-clock/export-service";
import { timeReportSource } from "../../src/lib/time-clock/export-source";
import { timeReviewSource, workedTimeEvidence } from "../../src/lib/time-clock/review-source";
import { issuePortalInviteTx, activatePortalTx, inPortalTx } from "../../src/lib/portal/auth";
import { submitIntakeTx, intakePortalScope } from "../../src/lib/intake/service";
import {
  saveConsentFormTx,
  respondToConsentTx,
  portalConsentDataTx,
  responseBasis,
  clinicalAccess,
  documentSource,
  publishDocumentTx,
} from "../../src/lib/clinical-portal/service";
import {
  saveMessagingPolicyTx,
  sendPatientMessageTx,
  changeConversationTx,
  conversationSourceTx,
} from "../../src/lib/clinical-messaging/service";
import { demoPolicy, policySnapshot } from "../../src/lib/clinical-messaging/contract";
import { fingerprint } from "../../src/lib/prescriptions/lifecycle";
import { releasePrescriptionTx, createAppointmentTx } from "../../src/lib/services";
import {
  recallPlansTx,
  recallSourceTx,
  recallAccess,
  saveRecallEntryTx,
  recordRecallContactTx,
  openingSuggestionsTx,
  bookRecallOpeningTx,
} from "../../src/lib/recalls/service";
import {
  initializeAccountingTx,
  postAccountingTx,
  buildPreview,
  config,
} from "../../src/lib/accounting/service";
import { accountingSource } from "../../src/lib/accounting/sources";
import {
  createAccountingPeriodTx,
  captureAccountingPeriodTx,
  periodEvidence,
} from "../../src/lib/accounting/period-service";
import {
  adoptCostPolicyTx,
  captureValuationTx,
  valuationEvidence,
} from "../../src/lib/inventory/valuation-service";
import { generateReportTx, definitionFingerprint } from "../../src/lib/reporting/service";
export async function executeOperations(
  tx: Tx,
  b: FoundationBundle,
  p: { practiceId: string; datasetId: string; anchorOn: string },
  catalog: Catalog,
) {
  const practice = await tx.practice.findUniqueOrThrow({ where: { id: p.practiceId } }),
    today = todayKey(practice.timezone),
    contexts = new Map<string, Context>();
  for (const r of b.records.filter((r) => r.table === "User")) {
    const u = await tx.user.findUniqueOrThrow({ where: { id: String(r.data.id) } }),
      m = await tx.membership.findFirst({
        where: { practiceId: p.practiceId, userId: u.id, active: true },
      });
    if (!m) continue;
    contexts.set(r.key, {
      userId: u.id,
      name: u.name,
      email: u.email,
      roles: m.roles,
      practiceId: practice.id,
      practiceName: practice.name,
      address: practice.address,
      timezone: practice.timezone,
    });
  }
  const doctor = contexts.get("alex-morgan")!,
    desk = contexts.get("taylor-reed")!,
    manager = contexts.get("melissa-grant")!,
    optician = contexts.get("rachel-bennett")!,
    biller = contexts.get("owen-price")!;
  const ref = (key: string) =>
      String(b.records.find((r) => r.table === "Patient" && r.key === key)!.data.id),
    loc = String(b.records.find((r) => r.table === "Location" && r.key === "boise")!.data.id),
    key = (s: string) => stableUuid(p.datasetId + ":" + s),
    reason =
      "Automatically authored fictional practice scenario; local simulation only; no real delivery, payment, identity verification or human clinical review.";
  const common = (s: string) => ({ operationKey: key(s), reason, reviewed: true as const });
  let stage = "starting";
  const step = async <T>(name: string, run: () => Promise<T>) => {
    stage = name;
    try {
      const r = await run();
      await tx.$executeRawUnsafe("SET CONSTRAINTS ALL IMMEDIATE");
      await tx.$executeRawUnsafe("SET CONSTRAINTS ALL DEFERRED");
      return r;
    } catch (e) {
      throw new Error("Operational scenario failed at " + name, { cause: e });
    }
  };
  const patient = async (k: string) => tx.patient.findUniqueOrThrow({ where: { id: ref(k) } });
  const financial = async (k: string, s: string) => ({
    patientId: ref(k),
    accountVersion: (await patient(k)).billingVersion,
    operationKey: key(s),
  });
  const schedule = await step("clinical fee schedule", () =>
    billing.createFeeScheduleTx(tx, doctor, { name: "Meadow office visits · fictional USD" }),
  );
  const fees = new Map<string, string>();
  for (const [code, name, amount] of [
    ["MV-EXAM", "Comprehensive office visit", "165.00"],
    ["MV-FOCUSED", "Focused office review", "85.00"],
    ["MV-FIT", "Contact lens fitting service", "95.00"],
    ["MV-LAB", "Single vision lab lens, each", "65.00"],
  ]) {
    const s = await step("service " + code, () =>
      billing.saveBillingServiceTx(tx, doctor, {
        version: 0,
        code,
        name,
        procedureCode: "",
        active: true,
      }),
    );
    fees.set(code, s.id);
    const f = await tx.billingFeeSchedule.findUniqueOrThrow({ where: { id: schedule.id } });
    await step("rate " + code, () =>
      billing.setFeeRateTx(tx, doctor, {
        scheduleId: schedule.id,
        serviceId: s.id,
        version: f.version,
        effectiveFrom: shiftDay(p.anchorOn, -730),
        amount,
      }),
    );
  }
  const invoices = new Map<string, string>(),
    policies = new Map<string, string>();
  for (const [name, scenario] of [
    ["oliver-brooks", "ACTIVE"],
    ["james-carter", "ACTIVE"],
    ["sophia-chen", "INACTIVE"],
    ["lucas-rivera", "PARTIAL"],
  ]) {
    const x = await patient(name),
      policy = await step("coverage " + name, () =>
        saveInsurancePolicyTx(tx, biller, {
          patientId: x.id,
          version: x.insuranceVersion,
          policy: {
            ...blankPolicy,
            kind: name === "oliver-brooks" ? "MEDICAL" : "VISION",
            payerName:
              name === "oliver-brooks"
                ? "Summit Health Demonstration"
                : "Northstar Vision Demonstration",
            payerId: name === "oliver-brooks" ? "SYNTH-MEDICAL" : "SYNTH-VISION",
            planName: "Local simulator example; no actual benefits",
            memberId: "DEMO-" + name.toUpperCase(),
            effectiveFrom: shiftDay(p.anchorOn, -730),
            notes: reason,
          },
        }),
      );
    policies.set(name, policy.id);
    const current = await patient(name);
    const r = await step("eligibility " + name, () =>
      requestEligibilityTx(tx, biller, {
        patientId: x.id,
        policyId: policy.id,
        version: current.insuranceVersion,
        demographicsVersion: current.demographicsVersion,
        policyVersion: 1,
        idempotencyKey: key("eligibility:" + name),
        adapterId: simulatorId,
        payerId: name === "oliver-brooks" ? "SYNTH-MEDICAL" : "SYNTH-VISION",
        providerId: doctor.userId,
        locationId: loc,
        serviceDate: today,
        category: name === "oliver-brooks" ? "MEDICAL_VISIT" : "EXAM",
        scenario,
      }),
    );
    if (scenario === "ACTIVE" && r.result) {
      const y = await patient(name);
      await step("eligibility review " + name, () =>
        reviewEligibilityTx(tx, biller, {
          patientId: x.id,
          resultId: r.result!.id,
          version: y.insuranceVersion,
          demographicsVersion: y.demographicsVersion,
          decision: "ACCEPT",
          identityReviewed: true,
          acknowledgeWarnings: true,
          note: reason,
        }),
      );
    }
  }
  for (const name of [
    "emma-wilson",
    "ava-patel",
    "mia-anderson",
    "grace-thompson",
    "liam-parker",
    "robert-ellis",
    "benjamin-ortiz",
    "nora-bennett",
  ]) {
    const x = await patient(name);
    await step("self-pay status " + name, () =>
      recordInsuranceStatusTx(tx, desk, {
        patientId: x.id,
        version: x.insuranceVersion,
        status: name === "nora-bennett" ? "UNKNOWN" : "SELF_PAY",
        note: reason,
      }),
    );
  }
  for (const name of [
    "emma-wilson",
    "james-carter",
    "sophia-chen",
    "oliver-brooks",
    "ava-patel",
    "lucas-rivera",
    "mia-anderson",
    "grace-thompson",
    "liam-parker",
    "robert-ellis",
    "benjamin-ortiz",
  ]) {
    const visit = await tx.encounter.findFirstOrThrow({
      where: { patientId: ref(name), practiceId: p.practiceId, status: "SIGNED" },
      orderBy: { clinicalOn: "desc" },
    });
    const inv = await step("invoice draft " + name, () =>
      billing.createInvoiceDraftTx(tx, biller, {
        patientId: ref(name),
        encounterId: visit.id,
        createKey: key("invoice:" + name),
      }),
    );
    invoices.set(name, inv.id);
    const code = ["mia-anderson", "lucas-rivera"].includes(name) ? "MV-FOCUSED" : "MV-EXAM";
    await step("invoice lines " + name, () =>
      billing.saveInvoiceDraftTx(tx, biller, {
        patientId: ref(name),
        invoiceId: inv.id,
        version: 1,
        feeScheduleId: schedule.id,
        lines: [
          {
            id: key("line:" + name),
            serviceId: fees.get(code),
            serviceDate: visit.clinicalOn!.toISOString().slice(0, 10),
            providerId: visit.providerId,
            units: 1,
            procedureCode: policies.has(name) ? "DEMOEXAM" : "",
            modifiers: "",
            responsibility: policies.has(name) ? "INSURANCE_PENDING" : "PATIENT",
          },
        ],
        notes: "Office review from the linked signed exam. Charges are fictional demo amounts.",
        responsibilityNote: policies.has(name)
          ? "Simulator responsibility pending; not verified payer coverage."
          : "Fictional self-pay charge agreed in the authored scenario.",
        reprice: false,
      }),
    );
    await step("invoice review " + name, () =>
      billing.reviewInvoiceTx(tx, biller, {
        patientId: ref(name),
        invoiceId: inv.id,
        version: 2,
        reviewed: true,
      }),
    );
    await step("invoice issue " + name, async () =>
      billing.issueInvoiceTx(tx, biller, {
        ...(await financial(name, "issue:" + name)),
        invoiceId: inv.id,
        version: 3,
        confirmed: true,
      }),
    );
  }
  for (const [name, amount] of [
    ["emma-wilson", "165.00"],
    ["mia-anderson", "40.00"],
    ["liam-parker", "165.00"],
    ["robert-ellis", "165.00"],
    ["benjamin-ortiz", "25.00"],
  ])
    await step("patient receipt " + name, async () =>
      billing.recordPaymentTx(tx, biller, {
        ...(await financial(name, "receipt:" + name)),
        invoiceId: invoices.get(name),
        amount,
        method: "CASH",
        reference: "DEMO-LOCAL-RECEIPT",
        note: reason,
        received: true,
      }),
    );
  await step("goodwill adjustment", async () =>
    billing.adjustInvoiceTx(tx, doctor, {
      ...(await financial("grace-thompson", "adjust:grace")),
      invoiceId: invoices.get("grace-thompson"),
      responsibility: "PATIENT",
      amount: "15.00",
      reason,
    }),
  );
  await step("unapplied patient credit", async () =>
    billing.recordPaymentTx(tx, biller, {
      ...(await financial("ava-patel", "credit:ava")),
      amount: "30.00",
      method: "CASH",
      reference: "DEMO-CREDIT",
      note: reason,
      received: true,
    }),
  );
  await step("receipt entered in error", async () =>
    billing.recordPaymentTx(tx, biller, {
      ...(await financial("benjamin-ortiz", "wrong-receipt")),
      amount: "10.00",
      method: "CASH",
      reference: "DEMO-CORRECTION",
      note: reason,
      received: true,
    }),
  );
  const wrong = await tx.billingEntry.findFirstOrThrow({
    where: { patientId: ref("benjamin-ortiz"), kind: "PAYMENT", amountMinor: -1000 },
  });
  await step("receipt correction", async () =>
    billing.reverseEntryTx(tx, doctor, {
      ...(await financial("benjamin-ortiz", "reverse-receipt")),
      entryId: wrong.id,
      reason: "Fictional duplicate receipt correction; no cash refund or money movement.",
    }),
  );
  const m = await patient("mia-anderson");
  await step("payment arrangement", () =>
    saveCollectionTaskTx(tx, biller, {
      patientId: m.id,
      operationKey: key("arrangement"),
      version: 0,
      collectionsVersion: m.collectionsVersion,
      task: {
        invoiceId: invoices.get("mia-anderson"),
        kind: "PAYMENT_ARRANGEMENT",
        status: "OPEN",
        title: "Two follow-up installments",
        note: "Fictional agreement: $25 installments; remaining balance is $45. No automatic debit.",
        dueOn: shiftDay(today, 14),
        installment: "25.00",
        assigneeId: biller.userId,
      },
    }),
  );
  // No posting timestamps are backdated: receivables truthfully start in the current aging bucket.
  for (const name of ["mia-anderson", "grace-thompson"]) {
    const x = await patient(name),
      source = await accountSource(tx, biller, x);
    await step("paper statement " + name, () =>
      createStatementTx(tx, biller, {
        patientId: x.id,
        operationKey: key("statement:" + name),
        accountVersion: x.billingVersion,
        collectionsVersion: x.collectionsVersion,
        sourceFingerprint: source.sourceFingerprint,
        reviewed: true,
        note: reason,
      }),
    );
  }
  for (const [name, scenario] of [
    ["oliver-brooks", "ACCEPTED"],
    ["james-carter", "ACCEPTED"],
    ["sophia-chen", "CLEARINGHOUSE_REJECTED"],
    ["lucas-rivera", "TIMEOUT"],
  ]) {
    const claim = await step("claim draft " + name, () =>
      claims.createClaimTx(tx, biller, { invoiceId: invoices.get(name) }),
    );
    const row = await tx.claim.findUniqueOrThrow({ where: { id: claim.id } }),
      data = row.data as unknown as ClaimData;
    const address = { line1: "1240 Alder Way", city: "Boise", state: "ID", postalCode: "83702" };
    await step("claim details " + name, () =>
      claims.saveClaimTx(tx, biller, {
        claimId: row.id,
        version: row.version,
        data: {
          ...data,
          policyId: policies.get(name),
          patientAddress: address,
          subscriberAddress: address,
          billingProvider: {
            name: "Meadow Vision — fictional identifier",
            npi: "1234567890",
            taxId: "123456789",
            address,
          },
          facility: { name: practice.name, address },
          providers: data.providers.map((v) => ({ ...v, npi: "1234567890" })),
          diagnoses: ["DEMODX"],
          lines: data.lines.map((v) => ({ ...v, placeOfService: "11", diagnosisPointers: [1] })),
          notes: reason,
        },
      }),
    );
    const x = await patient(name),
      cr = await tx.claim.findUniqueOrThrow({ where: { id: row.id } }),
      iv = await tx.billingInvoice.findUniqueOrThrow({ where: { id: cr.invoiceId } });
    await step("claim review " + name, () =>
      claims.reviewClaimTx(tx, biller, {
        claimId: cr.id,
        version: cr.version,
        demographicsVersion: x.demographicsVersion,
        insuranceVersion: x.insuranceVersion,
        invoiceVersion: iv.version,
        reviewed: true,
      }),
    );
    const reviewed = await tx.claim.findUniqueOrThrow({ where: { id: cr.id } });
    const queued = await step("claim queue " + name, () =>
      claims.queueClaimTx(tx, biller, {
        claimId: cr.id,
        version: reviewed.version,
        idempotencyKey: key("submit:" + name),
        adapterId: claimAdapterId,
        scenario,
        sandboxConfirmed: true,
      }),
    );
    await step("local claim simulator " + name, () =>
      claims.processClaimSubmissionTx(tx, biller, {
        submissionId: queued.submissionId,
        reconcile: false,
      }),
    );
    if (scenario === "ACCEPTED") {
      const received = await step("remittance " + name, () =>
        remit.simulateRemittanceTx(tx, biller, {
          submissionId: queued.submissionId,
          adapterId: remittanceAdapterId,
          requestKey: key("remit:" + name),
          scenario: name === "oliver-brooks" ? "SETTLED" : "DENIED",
          reference: "DEMO-REMIT-" + name,
        }),
      );
      if (name === "oliver-brooks") {
        const rr = await tx.remittance.findUniqueOrThrow({ where: { id: received.id } }),
          s = await remit.remittanceSourceTx(tx, biller, rr);
        await step("remittance review", () =>
          remit.reviewRemittanceTx(tx, biller, {
            remittanceId: rr.id,
            version: rr.version,
            accountVersion: s.p.billingVersion,
            sourceFingerprint: s.sourceFingerprint,
            note: reason,
            reviewed: true,
            patientConfirmed: true,
          }),
        );
        const cur = await tx.remittance.findUniqueOrThrow({ where: { id: rr.id } });
        await step("remittance posting", async () =>
          remit.postRemittanceTx(tx, biller, {
            remittanceId: cur.id,
            version: cur.version,
            accountVersion: (await patient(name)).billingVersion,
            operationKey: key("post-remit"),
            confirmed: true,
          }),
        );
      }
    }
  }
  // Retail stock stays in whole sealed packs/frames, and comes from the C receipt-backed catalog.
  const retail = await tx.billingFeeSchedule.findFirstOrThrow({
    where: { practiceId: p.practiceId, name: "Demo optical retail · USD" },
  });
  const retailVersion = await tx.billingFeeSchedule.findUniqueOrThrow({ where: { id: retail.id } });
  await step("lab lens retail rate", () =>
    billing.setFeeRateTx(tx, doctor, {
      scheduleId: retail.id,
      serviceId: fees.get("MV-LAB"),
      version: retailVersion.version,
      effectiveFrom: today,
      amount: "65.00",
    }),
  );
  const optical = [];
  for (const [name, state] of [
    ["emma-wilson", "DELIVERED"],
    ["james-carter", "READY"],
    ["sophia-chen", "ORDERED"],
    ["robert-ellis", "RETURNED"],
    ["liam-parker", "QUOTE"],
  ]) {
    const rx = await tx.prescription.findFirstOrThrow({
      where: { practiceId: p.practiceId, patientId: ref(name) },
      orderBy: { issuedAt: "desc" },
    });
    const cl = rx.kind === "CONTACT_LENS",
      params = rx.parameters as Record<string, Record<string, string>>;
    const item = await tx.inventoryItem.findFirstOrThrow({
      where: {
        practiceId: p.practiceId,
        category: cl ? "CONTACT_LENSES" : "FRAMES",
        ...(cl ? { model: params.OD.brand } : {}),
        sku: { startsWith: cl ? "MV-CL-" : "MV-FR-" },
      },
    });
    // Choose the exact prescribed retail power/toric parameters; no substitution or pack conversion.
    const items = cl
      ? await tx.inventoryItem.findMany({
          where: { practiceId: p.practiceId, category: "CONTACT_LENSES", model: params.OD.brand },
        })
      : await tx.inventoryItem.findMany({
          where: { practiceId: p.practiceId, category: "FRAMES" },
          orderBy: { sku: "asc" },
        });
    const chosen = cl
      ? items.find((i) => {
          const v = catalog.items.find((v) => v.sku === i.sku)!.parameters as Record<
            string,
            unknown
          >;
          return (
            v.purpose === "RETAIL" &&
            Number(v.sphere) === Number(params.OD.sphere) &&
            (!params.OD.cylinder || Number(v.cylinder) === Number(params.OD.cylinder)) &&
            (!params.OD.axis || Number(v.axis) === Number(params.OD.axis))
          );
        })
      : items[name === "robert-ellis" ? 20 : name === "liam-parker" ? 40 : 0];
    if (!chosen) throw Error("Exact prescribed retail item missing; no product substitution.");
    const stock = await tx.inventoryStock.findFirstOrThrow({
      where: { practiceId: p.practiceId, itemId: chosen.id, locationId: loc },
    });
    const service = await tx.billingService.findFirstOrThrow({
      where: { practiceId: p.practiceId, code: chosen.sku },
    });
    const quote = await step("optical quote " + name, () =>
      saveOpticalQuoteTx(tx, optician, {
        ...common("quote:" + name),
        id: "",
        version: 0,
        patientId: ref(name),
        prescriptionId: rx.id,
        feeScheduleId: retail.id,
        validUntil: shiftDay(today, 30),
        responsibilityNote: "Patient-selected fictional optical order; no insurer benefit assumed.",
        notes: cl
          ? "One OD sealed retail pack; other eye supply is not included in this order."
          : "Frame and two single-vision lab lenses; fitting measurements are authored demo values.",
        selections: {
          frame: cl ? "" : chosen.name,
          lensDesign: cl ? "" : "Single vision",
          material: cl ? "" : "Polycarbonate",
          coating: cl ? "" : "Anti-reflective",
          tint: "",
          pdOD: cl ? "" : name === "liam-parker" ? "29" : "31.5",
          pdOS: cl ? "" : name === "liam-parker" ? "29" : "31.5",
          heightOD: "",
          heightOS: "",
          labName: "Fictional local lab; no transmission",
          labInstructions:
            "Authored fictional fitting measurements; no actual lab transmission or human measurement asserted.",
        },
        lines: [
          {
            id: key("optical-line:" + name),
            category: cl ? "CONTACT_LENS" : "FRAME",
            description: chosen.name + (cl ? " · OD sealed retail pack" : ""),
            eye: cl ? "OD" : "NA",
            serviceId: service.id,
            quantity: 1,
            stockId: stock.id,
            lotId: "",
            responsibility: "PATIENT",
          },
          ...(!cl
            ? [
                {
                  id: key("lab-line:" + name),
                  category: "LENS",
                  description: "Single vision lab lens, each",
                  eye: "OU",
                  serviceId: fees.get("MV-LAB"),
                  quantity: 2,
                  stockId: "",
                  lotId: "",
                  responsibility: "PATIENT",
                },
              ]
            : []),
        ],
        remakeOfId: "",
        remakeVersion: 0,
      }),
    );
    for (const action of state === "QUOTE"
      ? []
      : state === "ORDERED"
        ? ["ISSUE"]
        : state === "READY"
          ? ["ISSUE", "IN_LAB", "READY"]
          : state === "RETURNED"
            ? ["ISSUE", "READY", "DELIVERED", "RETURN"]
            : ["ISSUE", "IN_LAB", "READY", "DELIVERED"]) {
      const s = await opticalSource(tx, doctor, quote.id);
      await step("optical " + name + " " + action, () =>
        actOpticalTx(tx, action === "RETURN" ? doctor : optician, {
          ...common("optical:" + name + ":" + action),
          id: quote.id,
          version: s.order.version,
          basisFingerprint: s.basisFingerprint,
          kind: action,
          reference: "DEMO-LOCAL-" + action,
          restockLineIds: action === "RETURN" ? [key("optical-line:" + name)] : [],
        }),
      );
    }
    optical.push({ patient: name, id: quote.id, state });
  }
  const emmaRx = await tx.prescription.findFirstOrThrow({
    where: { patientId: ref("emma-wilson"), practiceId: p.practiceId },
  });
  await step("fictional paper release", () =>
    releasePrescriptionTx(
      tx,
      desk,
      emmaRx.id,
      "ACKNOWLEDGED",
      "AUTOMATED FICTIONAL handout/acknowledgment scenario; no actual patient signature or delivery.",
    ),
  );
  // Trial use consumes catalog stock in its own exact whole-pack unit, separately from clinical dispenses.
  for (const name of ["james-carter", "ava-patel"]) {
    const rx = await tx.encounter.findFirstOrThrow({
        where: { patientId: ref(name), status: "SIGNED" },
        orderBy: { clinicalOn: "desc" },
      }),
      f = rx.findings as Record<string, string>;
    for (const eye of ["OD", "OS"]) {
      const items = await tx.inventoryItem.findMany({
          where: {
            practiceId: p.practiceId,
            model: name === "james-carter" ? "Biofinity" : "MyDay daily disposable",
          },
        }),
        item = items.find((i) => {
          const a = catalog.items.find((v) => v.sku === i.sku)!.parameters as Record<
            string,
            unknown
          >;
          return a.purpose === "TRIAL" && Number(a.sphere) === Number(f["sphere" + eye]);
        });
      if (!item) throw Error("Verified trial pack missing.");
      const source = await stockOperationSource(tx, doctor, item.id),
        stock = source.stocks.find((s) => s.locationId === loc)!;
      await step("trial stock " + name + eye, () =>
        postStockOperation(tx, doctor, {
          ...common("trial-stock:" + name + eye),
          kind: "ADJUST",
          itemId: item.id,
          stockId: stock.id,
          date: today,
          sourceFingerprint: source.fingerprint,
          reference: "DEMO-TRIAL-" + eye,
          direction: "REMOVE",
          quantity: "1",
          relatedMovementId: "",
          lotId: "",
          reason:
            "Fictional trial use for " +
            name +
            " " +
            eye +
            "; one " +
            item.stockUnit +
            "; no pack conversion.",
        }),
      );
    }
  }
  // Distinct operational assignments, with patient links and deliberate due dates.
  for (const [name, title, owner, offset] of [
    ["ava-patel", "Arrange contact lens follow-up", "rachel-bennett", 3],
    ["james-carter", "Contact patient about ready retail pack", "rachel-bennett", 0],
    ["sophia-chen", "Review clearinghouse rejection", "owen-price", 1],
    ["lucas-rivera", "Investigate uncertain simulator submission", "owen-price", 0],
    ["nora-bennett", "Review incomplete new-patient intake", "taylor-reed", 1],
    ["benjamin-ortiz", "Call about earlier follow-up opening", "taylor-reed", -1],
  ] as const) {
    await step("work task " + name, () =>
      saveWorkTaskTx(tx, desk, {
        patientId: ref(name),
        encounterId: "",
        visibility: "OPERATIONS",
        version: 0,
        operationKey: key("task:" + name),
        reason,
        task: {
          title,
          note: (
            {
              "ava-patel":
                "Arrange the post-trial visit and ask the patient to bring the trial lens details.",
              "james-carter":
                "The OD Biofinity retail pack is ready at Boise; OS supply is not part of this order.",
              "sophia-chen":
                "Review the local simulator rejection before preparing a corrected submission.",
              "lucas-rivera":
                "The local simulator transmission is uncertain; reconcile its status before retrying.",
              "nora-bennett":
                "Outside history and the previsit questionnaire still need staff review.",
              "benjamin-ortiz":
                "Offer a scheduling opening that meets the clinician-released follow-up date.",
            } as Record<string, string>
          )[name],
          assigneeId: contexts.get(owner)!.userId,
          dueOn: shiftDay(today, offset),
          priority: "ROUTINE",
          status: "OPEN",
        },
      }),
    );
  }
  // Corrections truthfully describe authored missing shifts; no clock device or historical punch is fabricated.
  const weekFrom = shiftDay(p.anchorOn, -16),
    weekThrough = shiftDay(weekFrom, 6);
  await step("pay category setup", () => adoptPayCategoriesTx(tx, manager, common("pay-setup")));
  const timeControls = [];
  for (const [staff, days, hours] of [
    ["jamie-lee", 5, 9],
    ["elena-vasquez", 4, 8],
    ["taylor-reed", 5, 8],
  ] as const) {
    const employee = contexts.get(staff)!,
      employeeLocation = (
        await tx.staffProfile.findFirstOrThrow({
          where: { practiceId: p.practiceId, userId: employee.userId },
        })
      ).locationIds[0];
    const instant = localInstant(weekFrom + "T00:00", practice.timezone).toISOString();
    await step("hour policy " + staff, () =>
      saveOvertimePolicyTx(tx, manager, {
        ...common("hours-policy:" + staff),
        userId: employee.userId,
        version: 0,
        effectiveAt: instant,
        anchorAt: instant,
        timezone: practice.timezone,
        employerName: "Meadow Vision demo employer",
        scopeConfirmed: true,
        locationIds: [employeeLocation],
        eligibility: "ELIGIBLE",
        breakTreatment: "UNPAID",
        warningHours: 38,
      }),
    );
    for (let i = 0; i < days; i++) {
      const day = shiftDay(weekFrom, i),
        source = await timeReviewSource(
          tx,
          p.practiceId,
          employee.userId,
          new Date().toISOString(),
        );
      const correction = await step("missing shift " + staff + i, () =>
        requestTimeCorrectionTx(tx, employee, {
          ...common("missing:" + staff + i),
          userId: employee.userId,
          sessionId: "",
          supersedesId: "",
          locationId: employeeLocation,
          timezone: practice.timezone,
          startedAt: day + "T08:00",
          endedAt: day + (hours === 9 ? "T17:30" : "T16:30"),
          breaks: [{ startsAt: day + "T12:00", endsAt: day + "T12:30" }],
          basisFingerprint: source.basisFingerprint,
        }),
      );
      await step("approve missing shift " + staff + i, () =>
        decideTimeCorrectionTx(tx, manager, {
          ...common("approve:" + staff + i),
          correctionId: correction.id,
          kind: "APPROVED",
        }),
      );
      await step("employee acknowledgment " + staff + i, () =>
        decideTimeCorrectionTx(tx, employee, {
          ...common("ack:" + staff + i),
          correctionId: correction.id,
          kind: "ACKNOWLEDGED",
        }),
      );
    }
    const sheet = await step("timesheet " + staff, () =>
      createTimeSheetTx(tx, employee, {
        ...common("sheet:" + staff),
        userId: employee.userId,
        from: weekFrom,
        through: weekThrough,
      }),
    );
    let row = await tx.timeSheet.findUniqueOrThrow({ where: { id: sheet.id } });
    const submittedSource = await timeReviewSource(
        tx,
        p.practiceId,
        employee.userId,
        new Date().toISOString(),
      ),
      submitted = workedTimeEvidence(
        submittedSource,
        p.practiceId,
        employee.userId,
        weekFrom,
        weekThrough,
        practice.timezone,
        new Date().toISOString(),
      );
    await step("submit timesheet " + staff, () =>
      changeTimeSheetTx(tx, employee, {
        ...common("submit-sheet:" + staff),
        sheetId: row.id,
        version: row.version,
        kind: "SUBMIT",
        previewFingerprint: submitted.fingerprint,
      }),
    );
    row = await tx.timeSheet.findUniqueOrThrow({ where: { id: sheet.id } });
    const source = await timeReviewSource(
        tx,
        p.practiceId,
        employee.userId,
        new Date().toISOString(),
      ),
      evidence = workedTimeEvidence(
        source,
        p.practiceId,
        employee.userId,
        weekFrom,
        weekThrough,
        practice.timezone,
        new Date().toISOString(),
      );
    await step("approve timesheet " + staff, () =>
      changeTimeSheetTx(tx, manager, {
        ...common("approve-sheet:" + staff),
        sheetId: row.id,
        version: row.version,
        kind: "APPROVE",
        previewFingerprint: evidence.fingerprint,
      }),
    );
    timeControls.push({
      employee: staff,
      workedHours: days * hours,
      weeklyOvertimeHours: Math.max(0, days * hours - 40),
      sheetId: sheet.id,
    });
  }
  const holidayOn = shiftDay(p.anchorOn, -6);
  const holiday = await step("holiday calendar", () =>
    saveHolidayTx(tx, manager, {
      ...common("holiday"),
      calendarCode: "DEMO-NOV",
      day: holidayOn,
      version: 0,
      name: "Fictional practice holiday",
      active: true,
      defaultMinutes: 480,
      eligibleUserIds: [],
    }),
  );
  for (const [staff, code, offset] of [
    ["jamie-lee", "PTO", 0],
    ["elena-vasquez", "SICK", 1],
    ["taylor-reed", "HOLIDAY", 3],
  ] as const) {
    const employee = contexts.get(staff)!,
      category = await tx.timePayCategory.findFirstOrThrow({
        where: { practiceId: p.practiceId, code },
      }),
      source = await timeReviewSource(tx, p.practiceId, employee.userId, new Date().toISOString()),
      day = shiftDay(p.anchorOn, -9 + offset);
    const entry = await step("pay designation " + code, async () =>
      requestPayEntryTx(tx, employee, {
        ...common("pay:" + code),
        userId: employee.userId,
        supersedesId: "",
        basisFingerprint: source.pay.basisFingerprint,
        mode: "ENTRY",
        categoryId: category.id,
        locationId: (
          await tx.staffProfile.findFirstOrThrow({
            where: { practiceId: p.practiceId, userId: employee.userId },
          })
        ).locationIds[0],
        timezone: practice.timezone,
        startedAt: day + "T09:00",
        endedAt: day + "T17:00",
        holidayId: code === "HOLIDAY" ? holiday.id : "",
        leaveId: "",
        workedSourceKey: "",
      }),
    );
    await step("approve pay " + code, () =>
      decidePayEntryTx(tx, manager, {
        ...common("pay-approve:" + code),
        entryId: entry.id,
        kind: "APPROVED",
      }),
    );
  }
  const timeSelection = {
    from: weekFrom,
    through: weekThrough,
    timezone: practice.timezone,
    employeeIds: timeControls.map((t) => contexts.get(t.employee)!.userId).sort(),
  };
  const timeReport = await timeReportSource(tx, manager, timeSelection, new Date().toISOString());
  const timeExport = await step("approved time export", () =>
    captureTimeExportTx(tx, manager, {
      ...common("time-export"),
      ...timeSelection,
      previewFingerprint: timeReport.previewFingerprint,
      supersedesId: "",
    }),
  );
  // Portal sessions are ordinary ephemeral authentication state, never importer-owned.
  const portalContexts = new Map<string, PortalContext>();
  for (const name of ["emma-wilson", "mia-anderson", "nora-bennett"]) {
    const x = await patient(name),
      invite = await step("portal invitation " + name, () =>
        issuePortalInviteTx(tx, desk, {
          patientId: x.id,
          demographicsVersion: x.demographicsVersion,
          identityVerified: true,
        }),
      );
    const token = new URL(invite.url, "http://localhost").searchParams.get("token")!;
    await step("fictional portal activation " + name, () =>
      activatePortalTx(tx, token, process.env.SEED_PASSWORD!),
    );
    const access = await tx.portalAccess.findUniqueOrThrow({
        where: { practiceId_patientId: { practiceId: p.practiceId, patientId: x.id } },
      }),
      session = await tx.portalSession.findFirstOrThrow({
        where: { accessId: access.id },
        orderBy: { createdAt: "desc" },
      });
    portalContexts.set(name, {
      practiceId: p.practiceId,
      patientId: x.id,
      accessId: access.id,
      accessVersion: access.version,
      sessionId: session.id,
      practiceName: practice.name,
      address: practice.address,
      timezone: practice.timezone,
      name: x.firstName + " " + x.lastName,
    });
  }
  const portalStep = async <T>(name: string, run: () => Promise<T>) => {
    const r = await step(name, run);
    await tx.$executeRaw`SELECT set_config('app.portal_patient_id','',true),set_config('app.intake_access','',true),set_config('app.intake_session','',true)`;
    return r;
  };
  for (const name of ["mia-anderson", "nora-bennett"]) {
    const ctx = portalContexts.get(name)!;
    await portalStep("patient intake " + name, () =>
      submitIntakeTx(tx, ctx, {
        operationKey: key("intake:" + name),
        appointmentId: "",
        appointmentVersion: 0,
        supersedesId: "",
        selfAttested: true,
        kind: "HISTORY",
        data: {
          visitReason:
            name === "nora-bennett"
              ? "New patient; will bring outside records."
              : "Follow-up for intermittent dryness; will bring product packaging.",
          allergies: { answer: "UNKNOWN", text: "" },
          medications: { answer: "UNKNOWN", text: "" },
          medicalHistory: { answer: "UNKNOWN", text: "" },
          ocularHistory: {
            answer: "REPORTED",
            text: "Fictional patient-reported intake; prior chart remains unchanged pending staff review.",
          },
          familyHistory: { answer: "UNKNOWN", text: "" },
          eyeEvents: { answer: "UNKNOWN", text: "" },
        },
      }),
    );
  }
  const form = await step("consent form", () =>
    saveConsentFormTx(tx, doctor, {
      ...common("consent-form"),
      formId: "",
      version: 0,
      code: "DEMO-PORTAL",
      title: "Portal document access acknowledgment",
      purpose: "Fictional software consent workflow",
      body: "This is an automatically authored fictional acknowledgment for testing portal document access. It is not a legal consent template, identity verification or authorization for actual care.",
      active: true,
    }),
  );
  for (const name of ["mia-anderson", "nora-bennett"]) {
    const ctx = portalContexts.get(name)!;
    await tx.$executeRaw`SELECT set_config('app.portal_patient_id',${ctx.patientId},true)`;
    const data = await inPortalTx(tx, ctx, async (tx) => {
        await intakePortalScope(tx, ctx);
        return portalConsentDataTx(tx, ctx);
      }),
      f = data.forms.find((f) => f.id === form.id)!;
    await portalStep("consent response " + name, () =>
      respondToConsentTx(tx, ctx, {
        operationKey: key("consent:" + name),
        formVersionId: f.id,
        previousId: "",
        version: 0,
        basisFingerprint: responseBasis(f, undefined),
        decision: name === "mia-anderson" ? "ACCEPT" : "DECLINE",
        selfAttested: true,
      }),
    );
  }
  await clinicalAccess(tx, doctor, "publish");
  const source = await documentSource(
    tx,
    doctor,
    ref("emma-wilson"),
    "VISIT_SUMMARY",
    (
      await tx.encounter.findFirstOrThrow({
        where: { patientId: ref("emma-wilson"), status: "SIGNED" },
        orderBy: { clinicalOn: "desc" },
      })
    ).id,
  );
  if (!source) throw Error("Clinical publication source missing.");
  const sourceId = (source as { sourceId: string }).sourceId;
  await step("explicit fictional visit publication", () =>
    publishDocumentTx(tx, doctor, {
      ...common("publish-emma"),
      patientId: ref("emma-wilson"),
      kind: "VISIT_SUMMARY",
      sourceId,
      basisFingerprint: fingerprint(source),
      title: "Distance vision review",
      summary:
        "AUTOMATICALLY AUTHORED FICTIONAL SUMMARY — no human clinical review. Distance blur and spectacle findings are recorded in this demo visit.",
      plan: "Review the spectacle prescription and optical selections at the next authored follow-up.",
      followUp:
        "Contact the practice for scheduling questions; this example does not provide medical advice.",
    }),
  );
  const policy = await step("nonurgent messaging settings", () =>
    saveMessagingPolicyTx(tx, doctor, {
      ...common("message-policy"),
      version: 0,
      ...demoPolicy,
      enabled: true,
    }),
  );
  const policyRow = await tx.clinicalMessagingPolicy.findUniqueOrThrow({
      where: { id: policy.id },
    }),
    mia = portalContexts.get("mia-anderson")!;
  const conversation = await portalStep("fictional patient conversation", () =>
    sendPatientMessageTx(tx, mia, {
      operationKey: key("mia-message"),
      conversationId: "",
      publicVersion: 0,
      subject: "Bringing my eye-drop packaging",
      topic: "FOLLOW_UP",
      body: "Fictional patient example: I can bring the bottle from home to confirm the product name at my follow-up. Should I bring my glasses too?",
      policyId: policy.id,
      policyFingerprint: fingerprint(policySnapshot(policyRow)),
      selfAttested: true,
    }),
  );
  const thread = await conversationSourceTx(tx, doctor, mia.patientId, conversation.id);
  await step("explicit fictional clinical reply", () =>
    changeConversationTx(tx, doctor, {
      operationKey: key("mia-reply"),
      patientId: mia.patientId,
      conversationId: conversation.id,
      version: thread.latest.version,
      basisFingerprint: thread.basisFingerprint,
      kind: "REPLY",
      body: "Fictional staff example: Please bring the product packaging and your current glasses for review. This message does not change medication instructions.",
      ownerId: "",
      team: "OPTOMETRISTS",
      dueOn: "",
      reviewed: true,
    }),
  );
  await recallAccess(tx, doctor, "publish");
  const plans = await recallPlansTx(tx, doctor, ref("benjamin-ortiz")),
    care = plans[0];
  if (!care) throw Error("Recall care plan source missing.");
  const recallFrom =
    care.payload.followUpOn > shiftDay(today, 1) ? care.payload.followUpOn : shiftDay(today, 1);
  const preferences = {
    fromOn: recallFrom,
    throughOn: shiftDay(recallFrom, 30),
    weekdays: [1, 2, 3, 4, 5],
    start: "09:00",
    end: "16:30",
    duration: 30,
    providerId: doctor.userId,
    locationId: loc,
    targetAppointmentId: "",
  };
  const recall = await step("clinician-released recall", () =>
    saveRecallEntryTx(tx, doctor, {
      ...common("recall"),
      patientId: ref("benjamin-ortiz"),
      recordId: "",
      version: 0,
      basisFingerprint: "0".repeat(64),
      action: "CREATE",
      kind: "RECALL",
      label: "Return follow-up scheduling",
      preferences,
      carePlanId: care.recordId,
      sourceFingerprint: care.basisFingerprint,
    }),
  );
  const r = await recallSourceTx(tx, desk, ref("benjamin-ortiz"), recall.id);
  await step("fictional phone contact", () =>
    recordRecallContactTx(tx, desk, {
      ...common("recall-contact"),
      patientId: ref("benjamin-ortiz"),
      recordId: recall.id,
      version: r.row.version,
      basisFingerprint: r.basisFingerprint,
      channel: "PHONE",
      outcome: "CALLBACK_REQUESTED",
      nextOn: shiftDay(today, 2),
    }),
  );
  const originalBooking = await step("original follow-up booking", () =>
    createAppointmentTx(tx, desk, {
      patientId: ref("benjamin-ortiz"),
      providerId: doctor.userId,
      locationId: loc,
      startsAt: localInstant(shiftDay(recallFrom, 14) + "T10:00", practice.timezone).toISOString(),
      duration: 30,
      reason: "Fictional follow-up booking before an earlier opening was accepted.",
      requireAvailability: true,
      confirmed: true,
      notificationChannels: [],
      notificationConsent: false,
    }),
  );
  const waiting = await step("waiting list", () =>
    saveRecallEntryTx(tx, desk, {
      ...common("waitlist"),
      patientId: ref("benjamin-ortiz"),
      recordId: "",
      version: 0,
      basisFingerprint: "0".repeat(64),
      action: "CREATE",
      kind: "WAITLIST",
      label: "Earlier opening requested",
      preferences: { ...preferences, targetAppointmentId: originalBooking.id },
      carePlanId: "",
      sourceFingerprint: "",
    }),
  );
  let bookedOpening: { id: string; localStartsAt: string } | null = null;
  for (let offset = 0; offset <= 20 && !bookedOpening; offset++) {
    const day = shiftDay(recallFrom, offset);
    if ([0, 6].includes(new Date(day + "T12:00Z").getUTCDay())) continue;
    for (const clock of [
      "09:00",
      "09:30",
      "10:00",
      "10:30",
      "11:00",
      "11:30",
      "13:00",
      "13:30",
      "14:00",
      "14:30",
      "15:00",
      "15:30",
      "16:00",
    ]) {
      const suggestions = await openingSuggestionsTx(tx, desk, {
        providerId: doctor.userId,
        locationId: loc,
        localStartsAt: day + "T" + clock,
        minutes: 30,
        cancellationId: "",
      });
      const match = suggestions.matches.find((m) => m.row.recordId === waiting.id);
      if (!match) continue;
      await step("fictional acceptance and booking", () =>
        bookRecallOpeningTx(tx, desk, {
          ...common("book-waitlist"),
          patientId: ref("benjamin-ortiz"),
          recordId: waiting.id,
          version: match.row.version,
          basisFingerprint: match.basisFingerprint,
          opening: suggestions.opening,
          openingFingerprint: suggestions.openingFingerprint,
          patientConfirmed: true,
        }),
      );
      bookedOpening = { id: waiting.id, localStartsAt: suggestions.opening.localStartsAt };
      break;
    }
  }
  if (!bookedOpening) throw Error("No valid future opening found; preserve the source schedule.");
  const bookedRecall = await recallSourceTx(tx, desk, ref("benjamin-ortiz"), recall.id);
  await step("close completed scheduling handoff", () =>
    saveRecallEntryTx(tx, desk, {
      ...common("close-recall"),
      patientId: ref("benjamin-ortiz"),
      recordId: recall.id,
      version: bookedRecall.row.version,
      basisFingerprint: bookedRecall.basisFingerprint,
      action: "CLOSE",
      kind: "RECALL",
      label: bookedRecall.row.label,
      preferences,
      carePlanId: "",
      sourceFingerprint: "",
      reason:
        "Fictional scheduling handoff completed through the linked waitlist booking; clinical follow-up remains pending.",
    }),
  );

  const completedTask = await tx.workTask.findFirstOrThrow({
    where: {
      practiceId: p.practiceId,
      patientId: ref("benjamin-ortiz"),
      title: "Call about earlier follow-up opening",
    },
  });
  await step("complete scheduling task", () =>
    saveWorkTaskTx(tx, desk, {
      patientId: completedTask.patientId,
      taskId: completedTask.id,
      encounterId: "",
      visibility: "OPERATIONS",
      version: completedTask.version,
      operationKey: key("complete-scheduling-task"),
      reason,
      task: {
        title: completedTask.title,
        note:
          "Earlier appointment accepted in the fictional phone scenario for " +
          bookedOpening.localStartsAt +
          ". Clinical follow-up remains pending.",
        assigneeId: desk.userId,
        dueOn: completedTask.dueOn,
        priority: "ROUTINE",
        status: "COMPLETED",
      },
    }),
  );

  // Post only native preview-supported sources. Exceptions remain visible, never forced balanced.
  await step("accounting setup", () => initializeAccountingTx(tx, manager, common("accounting")));
  await step("FIFO policy", () => adoptCostPolicyTx(tx, manager, common("fifo")));
  const operations = await tx.billingOperation.findMany({
    where: { practiceId: p.practiceId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  let journalCount = 0;
  for (const op of operations) {
    const source = await accountingSource(tx, manager, {
        sourceKind: "BILLING_OPERATION",
        sourceId: op.id,
      }),
      preview = await buildPreview(tx, manager, source, await config(tx, manager));
    if (!preview.issues.length && !preview.existingJournalId && preview.lines.length) {
      await step("journal " + op.kind, () =>
        postAccountingTx(tx, manager, {
          ...common("journal:" + op.id),
          sourceKind: "BILLING_OPERATION",
          sourceId: op.id,
          previewFingerprint: preview.fingerprint,
        }),
      );
      journalCount++;
    }
  }
  const receipts = await tx.inventoryReceipt.findMany({
    where: { practiceId: p.practiceId },
    orderBy: { id: "asc" },
  });
  for (const receipt of receipts) {
    const source = await accountingSource(tx, manager, {
        sourceKind: "INVENTORY_RECEIPT",
        sourceId: receipt.id,
      }),
      preview = await buildPreview(tx, manager, source, await config(tx, manager));
    if (!preview.issues.length && !preview.existingJournalId && preview.lines.length) {
      await step("receipt journal", () =>
        postAccountingTx(tx, manager, {
          ...common("receipt-journal:" + receipt.id),
          sourceKind: "INVENTORY_RECEIPT",
          sourceId: receipt.id,
          previewFingerprint: preview.fingerprint,
        }),
      );
      journalCount++;
    }
  }
  const fulfillment = await tx.opticalEvent.findMany({
    where: { practiceId: p.practiceId, kind: { in: ["DELIVERED", "RETURN"] } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  for (const event of fulfillment) {
    const source = await accountingSource(tx, manager, {
        sourceKind: "OPTICAL_EVENT",
        sourceId: event.id,
      }),
      preview = await buildPreview(tx, manager, source, await config(tx, manager));
    if (!preview.issues.length && !preview.existingJournalId && preview.lines.length) {
      await step("fulfillment cost journal", () =>
        postAccountingTx(tx, manager, {
          ...common("fulfillment-journal:" + event.id),
          sourceKind: "OPTICAL_EVENT",
          sourceId: event.id,
          previewFingerprint: preview.fingerprint,
        }),
      );
      journalCount++;
    }
  }
  const value = await valuationEvidence(tx, manager, shiftDay(p.anchorOn, -60), today);
  await step("recorded-cost valuation", () =>
    captureValuationTx(tx, manager, {
      ...common("valuation"),
      from: shiftDay(p.anchorOn, -60),
      through: today,
      previewFingerprint: value.fingerprint,
    }),
  );
  const priorFrom = p.anchorOn.slice(0, 7) === "2026-12" ? "2026-11-01" : shiftDay(p.anchorOn, -32),
    priorThrough = shiftDay(p.anchorOn, -2);
  const period = await step("prior-period review", () =>
    createAccountingPeriodTx(tx, manager, {
      ...common("prior-period"),
      name: "Prior-period review — retained exceptions",
      from: priorFrom,
      through: priorThrough,
    }),
  );
  const periodState = await periodEvidence(tx, manager, period.id, 1);
  await step("prior-period exception snapshot", () =>
    captureAccountingPeriodTx(tx, manager, {
      ...common("period-snapshot"),
      periodId: period.id,
      version: 1,
      kind: "SNAPSHOT",
      previewFingerprint: periodState.fingerprint,
      acknowledgedExceptionKeys: [],
    }),
  );
  const reports = [];
  for (const [owner, title, metrics] of [
    [
      doctor,
      "Clinical workday and unfinished charts",
      ["appointments.starts", "encounters.unsigned_created", "tasks.operations.active_due"],
    ],
    [manager, "Optical stock activity", ["inventory.movements_recorded"]],
    [
      biller,
      "Patient receipts and current receivables",
      ["financial.charges", "financial.recorded_payments", "financial.adjustments"],
    ],
    [
      desk,
      "Scheduling and reception follow-up",
      ["appointments.starts", "tasks.operations.active_due"],
    ],
  ] as const) {
    const report = await step("saved report " + title, () =>
      generateReportTx(tx, owner, {
        operationKey: key("report:" + title),
        reviewedTimezone: practice.timezone,
        registryFingerprint: definitionFingerprint(owner),
        title,
        from: shiftDay(p.anchorOn, -16),
        through: today,
        location: "",
        provider: "",
        metrics: [...metrics],
        reviewed: true,
      }),
    );
    reports.push({ title, id: report.id, owner: owner.email });
  }
  return {
    authorship: "AUTOMATED_FICTIONAL",
    externalDelivery: false,
    invoiceCount: invoices.size,
    optical,
    time: timeControls,
    timeExport: timeExport.id,
    bookedOpening,
    reports,
    journalsPosted: journalCount,
    ledgerRecordedOn: today,
    aging: "Current bucket only; ledger timestamps were not backdated.",
    priorPeriod: "Exception snapshot, not a closed or reconciled bank period.",
    lastStage: stage,
  };
}

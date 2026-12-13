import { revisionTimeEvidenceTx } from "@/lib/timestamp-evidence";
import { recallRecordTx } from "@/lib/recalls/service";
import { clinicalConversationRecordTx } from "@/lib/clinical-messaging/service";
import { createHash } from "node:crypto";
import { clinicalRecordTx, clinicalPublicationFilesTx } from "@/lib/clinical-portal/service";
import { intakeRecordTx } from "@/lib/intake/service";
import { referralRecordTx } from "@/lib/referrals/service";
import { orderRecordTx } from "@/lib/orders/service";
import { opticalRecordTx } from "@/lib/optical/service";
import { fittingRecordTx } from "@/lib/contact-lenses/service";
import { rxAccess, prescriptionStates, prescriptionHistory } from "@/lib/prescriptions/lifecycle";
import { refractionViews } from "@/lib/instruments/contract";
import { measurementEvidence } from "@/lib/measurements/service";
import { longitudinalRecord } from "@/lib/longitudinal/service";
import { patientProblemRecord } from "@/lib/problems/service";
import { appointmentSnapshot } from "@/lib/scheduling/revision";
import { zipSync, strToU8 } from "fflate";
import { context, authorize, can, audit } from "@/lib/auth";
import { inPractice } from "@/lib/db";
import { verifiedDocument } from "@/lib/documents";
import { textPdf } from "@/lib/pdf";
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await context();
  try {
    await authorize(ctx, "readChart");
  } catch {
    return new Response("Access denied", { status: 403 });
  }
  const { id } = await params;
  const patient = await inPractice(
    ctx.practiceId,
    async (tx) => {
      await rxAccess(tx, ctx);
      const row = await tx.patient.findFirst({
        where: { id, practiceId: ctx.practiceId },
        include: {
          eligibilityRequests: {
            include: { result: { include: { review: true } } },
            orderBy: { createdAt: "asc" },
          },
          insurancePolicies: true,
          insuranceRevisions: { orderBy: { workspaceVersion: "asc" } },
          insuranceEvidence: { orderBy: { workspaceVersion: "asc" } },
          demographicsRevisions: { orderBy: { version: "asc" } },
          activityLinks: {
            where: can(ctx, "billing")
              ? {}
              : {
                  event: {
                    NOT: [
                      { action: { startsWith: "BILLING_" } },
                      { action: { startsWith: "OPTICAL_" } },
                    ],
                  },
                },
            include: { event: true },
          },
          historyRevisions: { orderBy: { version: "asc" } },
          encounters: {
            include: {
              addenda: true,
              phraseUses: { orderBy: { createdAt: "asc" } },
              measurements: true,
              refractions: { include: { importedFrom: true } },
            },
          },
          prescriptions: { include: { release: true } },
          appointments: { include: { notices: true, revisions: { orderBy: { version: "asc" } } } },
          documents: true,
        },
      });
      if (!row) return null;
      const prescriptionLifecycle = {
        schemaVersion: 1,
        timeBasis: "UTC; expiration is inclusive in the clinic timezone",
        states: await prescriptionStates(tx, ctx, row.prescriptions),
        corrections: await prescriptionHistory(tx, ctx, id),
      };
      const appointmentEventTimes = await revisionTimeEvidenceTx(
        tx,
        ctx.practiceId,
        row.appointments.flatMap((a) => a.revisions),
      );
      return {
        ...row,
        appointmentEventTimes,
        prescriptionLifecycle,
        clinicalOrders: await orderRecordTx(tx, ctx, id),
        referrals: await referralRecordTx(tx, ctx, id),
        intake: await intakeRecordTx(tx, ctx, id),
        clinicalPortal: await clinicalRecordTx(tx, ctx, id),
        clinicalConversations: await clinicalConversationRecordTx(tx, ctx, id),
        recalls: await recallRecordTx(tx, ctx, id),
        clinicalPublicationFiles: await clinicalPublicationFilesTx(tx, ctx, id),
        contactLensFittings: await fittingRecordTx(tx, ctx, id),
        ...(can(ctx, "billing") ? { optical: await opticalRecordTx(tx, ctx, id) } : {}),
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
  if (!patient) return new Response("Patient not found", { status: 404 });
  const prescriptionLifecycle = patient.prescriptionLifecycle;
  const problemList = await patientProblemRecord(ctx, id);
  const medicationsCare = await longitudinalRecord(ctx, id);
  const measurementData = measurementEvidence(
    id,
    ctx.timezone,
    patient.encounters.map((e) => ({
      ...e,
      createdAt: e.createdAt.toISOString(),
      clinicalOn: e.clinicalOn?.toISOString() || null,
      signedAt: e.signedAt?.toISOString() || null,
      providerName: e.providerId,
      draftMeasurements: e.measurements.map((m) => ({
        ...m,
        measuredAt: m.measuredAt.toISOString(),
      })),
      draftRefractions: refractionViews(e.refractions),
    })),
  );
  if (patient.documents.reduce((n, d) => n + d.size, 0) > 100 * 1024 * 1024)
    return new Response("Export exceeds the local 100 MB limit. Export documents individually.", {
      status: 413,
    });
  try {
    const files: Record<string, Uint8Array> = {};
    const financial = can(ctx, "billing")
      ? await inPractice(ctx.practiceId, async (tx) => {
          // Serialize the financial snapshot with all posting operations for this patient.
          await tx.$queryRaw`SELECT id FROM "Patient" WHERE id=${id} AND "practiceId"=${ctx.practiceId} FOR UPDATE`;
          const where = { practiceId: ctx.practiceId, patientId: id };
          const invoices = await tx.billingInvoice.findMany({ where, include: { events: true } });
          const entries = await tx.billingEntry.findMany({ where });
          const allocations = await tx.billingAllocation.findMany({ where });
          const operations = await tx.billingOperation.findMany({ where });
          const claims = await tx.claim.findMany({
            where,
            include: { events: true, submissions: { include: { responses: true } } },
          });
          const remittances = await tx.remittance.findMany({
            where,
            include: { events: true, requests: true, postings: true },
          });
          const statements = await tx.billingStatement.findMany({
            where,
            include: { events: true, deliveries: true },
          });
          const collectionTasks = await tx.collectionTask.findMany({ where });
          const collectionEvents = await tx.collectionEvent.findMany({ where });
          const billingContactPreferences = await tx.billingContactPreference.findMany({ where });
          const collectionsRequests = await tx.collectionsRequest.findMany({ where });
          const portalThreads = await tx.portalThread.findMany({
            where,
            include: { messages: true },
          });
          const portalPayments = await tx.portalPaymentIntent.findMany({
            where,
            include: { events: true },
          });
          const portalEvents = await tx.portalEvent.findMany({ where });
          for (const statement of statements)
            files[`billing/statements/${statement.id}-original.pdf`] = new Uint8Array(
              statement.pdfBytes,
            );
          for (const invoice of invoices)
            if (invoice.pdfBytes)
              files[`billing/invoices/${invoice.id}-original.pdf`] = new Uint8Array(
                invoice.pdfBytes,
              );
          for (const entry of entries)
            if (entry.pdfBytes)
              files[`billing/receipts/${entry.id}-original.pdf`] = new Uint8Array(entry.pdfBytes);
          return {
            currency: "USD",
            invoices: invoices.map(({ pdfBytes: _pdf, ...row }) => row),
            entries: entries.map(({ pdfBytes: _pdf, ...row }) => row),
            allocations,
            operations,
            claims,
            remittances,
            statements: statements.map(({ pdfBytes: _pdf, ...s }) => s),
            collectionTasks,
            collectionEvents,
            billingContactPreferences,
            collectionsRequests,
            portalThreads,
            portalPayments,
            portalEvents,
          };
        })
      : undefined;
    const readiness = await inPractice(ctx.practiceId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Patient" WHERE id=${id} AND "practiceId"=${ctx.practiceId} FOR NO KEY UPDATE`;
      return tx.visitReadiness.findMany({
        where: { practiceId: ctx.practiceId, patientId: id },
        include: { events: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] } },
      });
    });
    const visitClosures = await inPractice(ctx.practiceId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Patient" WHERE id=${id} AND "practiceId"=${ctx.practiceId} FOR NO KEY UPDATE`;
      return tx.visitClosure.findMany({
        where: { practiceId: ctx.practiceId, patientId: id },
        include: { events: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] } },
      });
    });
    const workTasks = await inPractice(ctx.practiceId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Patient" WHERE id=${id} AND "practiceId"=${ctx.practiceId} FOR UPDATE`;
      return tx.workTask.findMany({
        where: { practiceId: ctx.practiceId, patientId: id },
        include: { events: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] } },
      });
    });
    const {
      encounters,
      documents,
      billingVersion,
      collectionsVersion,
      appointments,
      clinicalPublicationFiles,
      appointmentEventTimes,
      ...patientData
    } = patient;
    if (clinicalPublicationFiles.reduce((n, p) => n + p.pdf.length, 0) > 25 * 1024 * 1024)
      throw new Error("Clinical publication PDF export exceeds the 25 MB limit.");
    for (const p of clinicalPublicationFiles) {
      if (createHash("sha256").update(p.pdf).digest("hex") !== p.sha256)
        throw new Error("Clinical publication integrity check failed.");
      files[`clinical-portal/${p.id}.pdf`] = new Uint8Array(p.pdf);
    }
    files["record.json"] = strToU8(
      JSON.stringify(
        {
          schemaVersion: 7,
          workTasks,
          readiness,
          visitClosures,
          ...(financial ? { billing: financial, billingVersion, collectionsVersion } : {}),
          synthetic: true,
          exportedAt: new Date().toISOString(),
          practice: { name: ctx.practiceName, address: ctx.address },
          ...patientData,
          persistentProblems: problemList,
          medicationsCare,
          prescriptionLifecycle,
          timestampEvidenceSchema: 1,
          historicalEventTimeNotice:
            "Original event timestamps without attached proof may have an unverified timezone basis. No blanket offset is inferred; original values remain unchanged.",
          appointmentSnapshotTimeBasis: "UTC",
          appointmentRevisionTimeBasis: "EVIDENCE_DEPENDENT",
          appointments: appointments.map((a) => ({
            ...a,
            revisions: a.revisions.map((r) => ({
              ...r,
              eventTime: appointmentEventTimes[r.id],
              before: appointmentSnapshot(r.before),
              after: appointmentSnapshot(r.after),
            })),
          })),
          encounters: encounters.map(({ signedPdf: _pdf, ...e }) => ({
            ...e,
            startingPoints: patient.activityLinks
              .filter(
                (l) =>
                  l.event.entityType === "Encounter" &&
                  l.event.entityId === e.id &&
                  l.event.action.startsWith("REFRACTION_STARTING_POINT_"),
              )
              .map((l) => ({
                ...JSON.parse((l.event.detail as { payload: string }).payload),
                actorName: l.event.actorName,
                at: l.event.createdAt.toISOString(),
              })),
          })),
          documents: documents.map(({ storageKey: _key, ...d }) => ({
            ...d,
            included: d.status === "CLEAN",
          })),
        },
        null,
        2,
      ),
    );
    files["timestamp-evidence.json"] = strToU8(
      JSON.stringify(
        {
          schemaVersion: 1,
          timezone: ctx.timezone,
          originalHistoryPreserved: true,
          appointmentRevisionEventTimes: appointmentEventTimes,
          note: "Interpreted event times are separate evidence. UTC_CONTRACT records storage convention, not clinical review; UNVERIFIED does not assert a timezone. Snapshot appointment start/end/confirmation instants remain UTC.",
        },
        null,
        2,
      ) + "\n",
    );
    files["measurement-observations.json"] = strToU8(
      JSON.stringify(measurementData, null, 2) + "\n",
    );
    for (const e of encounters) {
      if (e.signedPdf)
        files[`encounters/${e.id}/signed-original.pdf`] = new Uint8Array(e.signedPdf);
      if (e.addenda.length)
        files[`encounters/${e.id}/addenda.pdf`] = new Uint8Array(
          await textPdf(
            ctx.practiceName,
            "Attributed addenda — read with the original signed chart",
            e.addenda.map((a) => [`${a.authorName} | ${a.createdAt.toISOString()}`, a.text]),
          ),
        );
    }
    for (const d of documents)
      if (d.status === "CLEAN")
        files[`documents/${d.id}-${d.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`] = new Uint8Array(
          await verifiedDocument(d),
        );
    files["README.txt"] = strToU8(
      "SYNTHETIC RECORD — NOT FOR PATIENT CARE\ntimestamp-evidence.json preserves separate UTC-contract, investigated and unverified event-time evidence. Original revision fields are unchanged; use attached evidence when interpreting event times. Other historical event timestamps without proof may have an unverified basis.\nmeasurement-observations.json contains derived signed/draft measurement evidence and comparison eligibility; original source values remain in record.json.\nrecord.json includes recalls schema 1 with original scheduling preferences, clinical handoff provenance, contact attempts and atomic appointment links; a booked recall does not mark clinical care complete.\nrecord.json includes clinicalConversations schema 1 with original patient messages, published replies, private staff notes, routing/status history and acknowledged messaging policies; messages do not automatically change chart findings.\nrecord.json includes clinicalPortal schema 1 with approved publication snapshots, hashes, visibility events, exact consent responses and staff review history. Original approved PDFs are included under clinical-portal/ with their preserved hashes, including withdrawn copies as historical evidence.\nrecord.json includes intake with original patient submissions and attributed field reconciliation evidence; submission alone does not change chart values.\nrecord.json includes referrals with original destination, packet manifest/hash metadata, dispatch corrections and closure/reopening evidence; packet preparation does not assert delivery.\nrecord.json includes clinicalOrders with original orders, manual result receipts, acknowledgment, contact/exception history and captured follow-through/task state, entered-in-error and cancellation history; receipt does not assert review or patient notification.\nrecord.json includes optical quotes, order events, stock holds and ledger links for billing-authorized exports.\nrecord.json includes contactLensFittings trial-only episodes and immutable history.\nrecord.json includes prescriptionLifecycle states and attributed correction relationships; original issued prescriptions and release evidence remain intact.\nrecord.json contains structured records, prescriptions, release evidence, appointments, and attachment metadata.\nSigned PDFs are the original preserved documents. Read addenda alongside them.\nQuarantined or rejected attachments are listed in record.json but deliberately excluded.\n",
    );
    const archive = zipSync(files);
    await inPractice(ctx.practiceId, (tx) =>
      audit(tx, ctx, "PATIENT_EXPORTED", "Patient", id, { files: Object.keys(files).length }),
    );
    return new Response(new Uint8Array(archive), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${patient.mrn}-record.zip"`,
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return new Response("Export failed. No complete archive was produced.", { status: 500 });
  }
}

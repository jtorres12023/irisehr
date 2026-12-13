import { Prisma } from "@prisma/client";
import { makeClient } from "../../src/lib/client";
import type { Tx } from "../../src/lib/db";
import type { Context } from "../../src/lib/auth";
import {
  startEncounterTx,
  saveEncounterTx,
  signEncounterTx,
  addAddendumTx,
  updateHistoryTx,
  issuePrescriptionTx,
} from "../../src/lib/services";
import { savePatientProblemTx } from "../../src/lib/problems/service";
import {
  saveLongitudinalEntryTx,
  reconcileMedicationsTx,
  longitudinalState,
} from "../../src/lib/longitudinal/service";
import { saveFittingTx, fittingRecordTx } from "../../src/lib/contact-lenses/service";
import { finalizeFittingTx } from "../../src/lib/contact-lenses/finalization";
import {
  saveOrderCatalogTx,
  createClinicalOrderTx,
  mutateClinicalOrderTx,
  orderSource,
} from "../../src/lib/orders/service";
import { createReferralTx } from "../../src/lib/referrals/service";
import {
  clinicalPlan,
  clinicalStories,
  visitDates,
  storyFindings,
  type ClinicalPack,
  type ClinicalPlan,
  type Story,
} from "../../src/lib/demo/clinical-pack";
import type { FoundationBundle } from "../../src/lib/demo/foundation-plan";
import { stableUuid } from "../../src/lib/demo/foundation";
import { ownershipExpectations } from "../../src/lib/demo/ownership";
import { digest } from "../../src/lib/demo/manifest";
import {
  localPair,
  targetEnvironment,
  marker,
  assertE2EEnvironment,
  type Env,
} from "../../src/lib/demo/environment";
import { shiftDay } from "../../src/lib/scheduling/calendar";
import { todayKey } from "../../src/lib/format";
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const tables = [
  "AppointmentRevision",
  "Encounter",
  "Addendum",
  "Measurement",
  "Prescription",
  "AuditEvent",
  "PatientHistoryRevision",
  "PatientActivityLink",
  "PatientProblemRevision",
  "PatientProblemOperation",
  "PatientClinicalRevision",
  "MedicationReconciliation",
  "ContactLensEvent",
  "ContactLensFinalization",
  "ClinicalOrderCatalogVersion",
  "ClinicalOrder",
  "ClinicalOrderEvent",

  "ClinicalOrderResult",
  "ClinicalReferral",
  "ClinicalReferralEvent",

  "WorkTask",
  "WorkTaskEvent",
] as const;
const quote = (s: string) => '"' + s.replaceAll('"', '""') + '"';
async function fp(tx: Tx, table: string, id: string) {
  const [r] = await tx.$queryRawUnsafe<{ fingerprint: string }[]>(
    `SELECT encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') AS fingerprint FROM ${quote(table)} t WHERE ${quote(table === "PatientActivityLink" ? "eventId" : "id")}=$1`,
    id,
  );
  return r?.fingerprint;
}
async function guard(tx: Tx) {
  const [d] = await tx.$queryRaw<
    { name: string; marker: string }[]
  >`SELECT current_database() AS name,shobj_description(oid,'pg_database') AS marker FROM pg_database WHERE datname=current_database()`;
  if (
    d.name === "iris_test" &&
    process.env.IRIS_RUN_CONTEXT === "test" &&
    process.env.NODE_ENV === "test"
  )
    return;
  if (d.name === "iris_e2e" && d.marker === marker("e2e")) {
    assertE2EEnvironment(process.env);
    return;
  }
  if (d.name !== "iris_demo" || d.marker !== marker("demo"))
    throw new Error("Clinical loading requires the marked isolated demo database.");
}
export async function inspectClinicalTx(tx: Tx, pack: ClinicalPack, b: FoundationBundle) {
  await guard(tx);
  await tx.$executeRawUnsafe("SET LOCAL TIME ZONE 'UTC'");
  const p = clinicalPlan(pack, b),
    blockers: string[] = [];
  const base = await tx.demoDataset.findUnique({ where: { id: p.foundationDatasetId } });
  if (
    !base ||
    base.manifestFingerprint !== p.foundationFingerprint ||
    base.environmentFingerprint !== p.environmentFingerprint
  )
    blockers.push("The exact loaded foundation contract is required.");
  const claims = await tx.demoOwnedRecord.findMany(),
    advances = await tx.demoRecordAdvance.findMany(),
    expected = ownershipExpectations(claims, advances);
  const required = b.records.filter(
    (r) =>
      (r.table === "Patient" && r.data.practiceId === p.practiceId) ||
      (r.table === "Practice" && r.key === "meadow-vision") ||
      (r.table === "User" && ["alex-morgan", "priya-shah"].includes(r.key)) ||
      (r.table === "Appointment" && String(r.data.startsAt).slice(0, 10) === p.anchorOn),
  );
  for (const r of required) {
    const c = claims.find((c) => c.tableName === r.table && c.recordId === r.data.id);
    if (
      !c ||
      c.datasetId !== p.foundationDatasetId ||
      (await fp(tx, r.table, String(r.data.id))) !== expected.get(c.id)
    )
      blockers.push(
        "A required patient/provider/appointment is missing, unowned or manually edited.",
      );
  }
  const dataset = await tx.demoDataset.findUnique({ where: { id: p.datasetId } });
  if (
    dataset &&
    (dataset.manifestFingerprint !== p.manifestFingerprint ||
      dataset.environmentFingerprint !== p.environmentFingerprint)
  )
    blockers.push("Clinical contract differs from its immutable version.");
  const records = [];
  for (const c of claims.filter((c) => c.datasetId === p.datasetId)) {
    if (!tables.includes(c.tableName as (typeof tables)[number]))
      throw new Error("Unsupported clinical ownership table.");
    const current = await fp(tx, c.tableName, c.recordId);
    records.push({
      table: c.tableName,
      id: c.recordId,
      status: !current
        ? "MISSING_PRESERVE"
        : current === expected.get(c.id)
          ? "OWNED_UNCHANGED"
          : "CHANGED_PRESERVE",
    });
  }
  if (records.some((r) => r.status !== "OWNED_UNCHANGED") || (dataset && !records.length))
    blockers.push("A clinical import row is missing or changed; preserve it.");
  if (
    !dataset &&
    (await tx.encounter.count({
      where: {
        practiceId: p.practiceId,
        patientId: {
          in: required.filter((r) => r.table === "Patient").map((r) => String(r.data.id)),
        },
      },
    }))
  )
    blockers.push("Existing clinical encounters require review; no automatic adoption.");
  return {
    phase: "16.1D",
    database: p.target.database,
    datasetId: p.datasetId,
    anchorOn: p.anchorOn,
    blocked: !!blockers.length,
    blockers: [...new Set(blockers)],
    alreadyLoaded: !!dataset,
    planned: {
      patients: p.patients,
      signedVisits: p.signedVisits,
      draftVisits: p.draftVisits,
      historySections: p.historySections,
    },
    records,
    willDelete: false,
    willOverwriteManualEdits: false,
  };
}
export async function applyClinicalTx(tx: Tx, pack: ClinicalPack, b: FoundationBundle) {
  await guard(tx);
  await tx.$executeRawUnsafe("SET LOCAL TIME ZONE 'UTC'");
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('iris-demo-foundation'))`;
  const preview = await inspectClinicalTx(tx, pack, b);
  if (preview.blocked) throw new Error(preview.blockers.join(" "));
  if (preview.alreadyLoaded) return { ...preview, created: 0, advanced: 0 };
  const p = clinicalPlan(pack, b);
  if (p.anchorOn > todayKey("America/Boise"))
    throw new Error("Clinical import dates cannot be in the future.");
  await tx.demoDataset.create({
    data: {
      id: p.datasetId,
      packId: p.packId,
      packVersion: p.packVersion,
      snapshotId: p.snapshotId,
      mode: p.mode,
      anchorOn: new Date(p.anchorOn),
      timezone: "America/Boise",
      manifestFingerprint: p.manifestFingerprint,
      environmentFingerprint: p.environmentFingerprint,
      manifest: json({
        pack,
        foundationDatasetId: p.foundationDatasetId,
        clinicalReview: "NOT_HUMAN_REVIEWED",
      }),
    },
  });
  const initialRows = new Map<string, Map<string, string>>();
  for (const table of tables) {
    const rows = await tx.$queryRawUnsafe<{ id: string; fingerprint: string }[]>(
      `SELECT ${quote(table === "PatientActivityLink" ? "eventId" : "id")} AS id,encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') AS fingerprint FROM ${quote(table)} t WHERE "practiceId"=$1`,
      p.practiceId,
    );
    initialRows.set(table, new Map(rows.map((r) => [r.id, r.fingerprint])));
  }
  const oldClaims = await tx.demoOwnedRecord.findMany(),
    expected = ownershipExpectations(oldClaims, await tx.demoRecordAdvance.findMany());
  const practice = await tx.practice.findUniqueOrThrow({ where: { id: p.practiceId } }),
    contexts = new Map<string, Context>();
  for (const key of ["alex-morgan", "priya-shah"]) {
    const id = String(b.records.find((r) => r.table === "User" && r.key === key)!.data.id),
      u = await tx.user.findUniqueOrThrow({ where: { id } }),
      m = await tx.membership.findFirstOrThrow({
        where: { userId: id, practiceId: p.practiceId, active: true },
      });
    contexts.set(key, {
      userId: id,
      name: u.name,
      email: u.email,
      practiceId: p.practiceId,
      practiceName: practice.name,
      address: practice.address,
      timezone: practice.timezone,
      roles: m.roles,
    });
  }
  await tx.$executeRaw`SELECT set_config('app.tenant_id',${p.practiceId},true)`;
  const key = (v: string) => stableUuid(p.datasetId + ":" + v),
    reason =
      "Fictional clinical pack authored for software review; automatically imported, not human clinical review.";
  const common = (v: string) => ({ operationKey: key(v), reason, reviewed: true });
  const meta = (scenario: string, day: string) =>
    json({
      kind: "AUTOMATED_FICTIONAL",
      datasetId: p.datasetId,
      scenarioKey: scenario,
      clinicalOn: day,
      importedAt: new Date().toISOString(),
      humanReviewed: false,
    });
  const changed = new Set<string>(),
    latest = new Map<
      string,
      { id: string; version: number; patientId: string; ctx: Context; story: Story }
    >();
  for (const [n, s] of clinicalStories(pack).entries()) {
    const r = b.records.find((r) => r.table === "Patient" && r.key === s.key)!,
      patientId = String(r.data.id),
      ctx = contexts.get(n % 2 ? "priya-shah" : "alex-morgan")!;
    let patient = await tx.patient.findUniqueOrThrow({ where: { id: patientId } });
    let version = patient.historyVersion;
    const status = s.allergy === "NONE" ? "NONE" : s.allergy === "UNKNOWN" ? "UNKNOWN" : "PRESENT";
    version = await updateHistoryTx(tx, ctx, patientId, version, "allergies", {
      status,
      notes: status === "UNKNOWN" ? "Allergy details not confirmed in the reported history." : "",
      entries:
        status === "PRESENT"
          ? [
              {
                substance: s.allergy.split(" — ")[0],
                reaction: s.allergy.split(" — ")[1],
                severity: "MODERATE",
              },
            ]
          : [],
    });
    for (const [section, text] of [
      [
        "medications",
        s.medication
          ? `${s.medication} — patient reported; details require confirmation.`
          : s.focus === "NEW" || s.medical.includes("not")
            ? "Medication list not confirmed at this review."
            : "No current medicines reported.",
      ],
      ["medicalHistory", s.medical],
      ["ocularHistory", s.ocular],
    ])
      version = await updateHistoryTx(tx, ctx, patientId, version, section, { text });
    version = await updateHistoryTx(tx, ctx, patientId, version, "familyHistory", {
      status: s.family.includes("unsure") || s.focus === "NEW" ? "UNKNOWN" : "PRESENT",
      notes: s.family,
      entries:
        s.family.includes("unsure") || s.focus === "NEW"
          ? []
          : [
              {
                condition: s.family,
                relative: "Patient-reported family history",
                notes: "No outside records supplied.",
              },
            ],
    });
    version = await updateHistoryTx(tx, ctx, patientId, version, "eyeEvents", {
      status: s.focus === "POSTOP" ? "PRESENT" : s.focus === "NEW" ? "UNKNOWN" : "NONE",
      notes: s.focus === "NEW" ? "Outside history not yet supplied." : "",
      entries:
        s.focus === "POSTOP"
          ? [
              {
                kind: "SURGERY",
                description: "Cataract surgery, patient reported",
                eye: "OU",
                date: "",
                provider: "Outside practice; details not supplied",
                notes:
                  "Patient reports surgery in 2019; exact date unknown. Not a verified operative record.",
              },
            ]
          : [],
    });
    changed.add("Patient:" + patientId);
    const dates = visitDates(s, pack, p.anchorOn);
    for (const [i, day] of dates.entries()) {
      const encounter = await startEncounterTx(
        tx,
        ctx,
        {
          patientId,
          template:
            s.focus === "CONTACT"
              ? "CONTACT_LENS"
              : i === dates.length - 1 && ["SURFACE", "MONITORING"].includes(s.focus)
                ? "PROBLEM"
                : "COMPREHENSIVE",
        },
        { clinicalOn: day, provenance: meta(s.key, day) },
      );
      const saved = await saveEncounterTx(
        tx,
        ctx,
        encounter.id,
        encounter.version,
        storyFindings(s, day, i),
        s.problem,
        "",
      );
      await signEncounterTx(tx, ctx, encounter.id, saved);
      if (i === dates.length - 1 && ["robert-ellis", "mia-anderson"].includes(s.key))
        await addAddendumTx(
          tx,
          ctx,
          encounter.id,
          "AUTOMATED FICTIONAL EXAMPLE — no human clinical review. " +
            (s.key === "robert-ellis"
              ? "Surgery year is patient-reported as 2019; exact operative date, implant details and outside records remain unavailable. This clarification does not replace the signed exam."
              : "Patient reports lubricant use, but product name and dosing are unconfirmed. No medication order is implied by this history clarification."),
        );
      latest.set(s.key, { id: encounter.id, version: saved + 1, patientId, ctx, story: s });
    }
    if (s.draft) {
      const appointment = await tx.appointment.findFirst({
        where: {
          practiceId: p.practiceId,
          patientId,
          startsAt: {
            gte: new Date(p.anchorOn + "T00:00Z"),
            lt: new Date(shiftDay(p.anchorOn, 1) + "T12:00Z"),
          },
          status: { notIn: ["CANCELLED", "NO_SHOW", "COMPLETED"] },
        },
        orderBy: { startsAt: "asc" },
      });
      const draftCtx = appointment
        ? [...contexts.values()].find((c) => c.userId === appointment.providerId) || ctx
        : ctx;
      const encounter = await startEncounterTx(
        tx,
        draftCtx,
        {
          patientId,
          template: s.focus === "CONTACT" ? "CONTACT_LENS" : "COMPREHENSIVE",
          ...(appointment ? { appointmentId: appointment.id } : {}),
        },
        { clinicalOn: p.anchorOn, provenance: meta(s.key, p.anchorOn) },
      );
      await saveEncounterTx(
        tx,
        draftCtx,
        encounter.id,
        encounter.version,
        storyFindings(s, p.anchorOn, 2, true),
        "",
        "",
      );
      if (appointment) changed.add("Appointment:" + appointment.id);
    }
    if (!pack.stories.some((v) => v.key === s.key) || s.focus === "NEW") continue;
    const source = latest.get(s.key)!;
    await savePatientProblemTx(tx, ctx, {
      ...common("problem:" + s.key),
      patientId,
      problemId: "",
      version: 0,
      fields: {
        label: s.problem,
        code: "",
        eye: "OU",
        status: "ACTIVE",
        verification: s.focus === "MONITORING" ? "SUSPECTED" : "CONFIRMED",
        onsetOn: dates[0],
        resolvedOn: "",
        notes: "Authored fictional problem entry; no diagnosis inferred from measurements.",
      },
      sourceEncounterId: "",
      sourceField: "MANUAL",
      sourceFingerprint: "",
      reviewEncounterId: "",
    });
    if (s.medication)
      await saveLongitudinalEntryTx(tx, ctx, {
        ...common("medication:" + s.key),
        kind: "MEDICATION",
        patientId,
        recordId: "",
        version: 0,
        sourceEncounterId: "",
        sourceField: "MANUAL",
        sourceFingerprint: "",
        fields: {
          name: s.medication,
          strength: "",
          dose: "",
          route: s.focus === "SURFACE" ? "Ophthalmic" : "Reported oral medicine",
          frequency: "Patient report; regimen not confirmed",
          eye: s.focus === "SURFACE" ? "OU" : "NA",
          status: "ACTIVE",
          verification: "REPORTED",
          reportedBy: "PATIENT",
          startedOn: "",
          stoppedOn: "",
          notes: "Fictional reported medication, not a prescription or dispensing instruction.",
        },
      });
    const state = await longitudinalState(tx, ctx, patientId);
    await reconcileMedicationsTx(tx, ctx, {
      ...common("med-review:" + s.key),
      patientId,
      basisFingerprint: state.basisFingerprint,
      state: s.medication
        ? "RECONCILED"
        : s.medical.includes("not")
          ? "UNABLE_TO_CONFIRM"
          : "NO_CURRENT_MEDICATIONS",
      legacyAcknowledged: true,
    });
    await saveLongitudinalEntryTx(tx, ctx, {
      ...common("care:" + s.key),
      kind: "CARE_PLAN",
      patientId,
      recordId: "",
      version: 0,
      sourceEncounterId: "",
      sourceField: "MANUAL",
      sourceFingerprint: "",
      fields: {
        title: s.title + " follow-through",
        description: storyFindings(s, dates.at(-1)!, 2).plan,
        status: "ACTIVE",
        followUpOn: shiftDay(p.anchorOn, s.followUpDays),
        relatedProblemId: "",
      },
      taskMode: "NONE",
      taskVersion: 0,
      assigneeId: "",
      taskStatus: "OPEN",
      priority: "ROUTINE",
    });
    if (["emma-wilson", "oliver-brooks", "liam-parker", "robert-ellis"].includes(s.key)) {
      const f = storyFindings(s, dates.at(-1)!, 2),
        parameters = {
          OD: {
            sphere: f.sphereOD,
            cylinder: f.cylinderOD,
            axis: f.axisOD,
            add: f.addOD,
            brand: "",
            baseCurve: "",
            diameter: "",
          },
          OS: {
            sphere: f.sphereOS,
            cylinder: f.cylinderOS,
            axis: f.axisOS,
            add: f.addOS,
            brand: "",
            baseCurve: "",
            diameter: "",
          },
          notes:
            "Fictional spectacle prescription from the imported exam; delivery acknowledgment remains pending.",
        };
      await issuePrescriptionTx(
        tx,
        ctx,
        {
          kind: "SPECTACLE",
          patientId,
          expiresAt: shiftDay(new Date().toISOString().slice(0, 10), 366),
          medicalReason: "",
          parameters,
        },
        {
          encounterId: source.id,
          version: source.version,
          eyes: ["OD", "OS"],
          includeAdd: !!s.add,
          reviewed: true,
        },
        undefined,
        undefined,
        meta(s.key, p.anchorOn),
      );
    }
  }
  // Three coherent fitting episodes; finalization uses native selected-trial/follow-up evidence.
  for (const name of ["james-carter", "sophia-chen", "ava-patel"]) {
    const item = latest.get(name)!,
      { ctx, story: s, patientId } = item;
    const fittingBase = {
      patientId,
      encounterId: item.id,
      encounterVersion: item.version,
      ...common("fit-open:" + name),
    };
    const opened = await saveFittingTx(tx, ctx, {
      ...fittingBase,
      kind: "OPEN",
      episodeId: "",
      version: 0,
      title: s.title,
    });
    const episodeId = opened.episodeId;
    let record = await fittingRecordTx(tx, ctx, patientId),
      episode = record.episodes.find((e) => e.id === episodeId)!;
    for (const eye of ["OD", "OS"] as const) {
      await saveFittingTx(tx, ctx, {
        ...fittingBase,
        ...common("trial:" + name + eye),
        kind: "TRIAL",
        episodeId,
        version: episode.version,
        trialId: "",
        trialVersion: 0,
        fields: {
          eye,
          brand: s.brand,
          sphere: String(s[`sphere${eye}`]),
          cylinder: String(s[`cylinder${eye}`] || ""),
          axis: s[`axis${eye}`] ? String(s[`axis${eye}`]) : "",
          add: "",
          baseCurve: s.brand === "MyDay daily disposable" ? "8.4" : "8.6",
          diameter: s.brand === "Biofinity" ? "14.0" : s.brand === "MyDay toric" ? "14.5" : "14.2",
          design: s.brand === "MyDay toric" ? "Toric" : "Spherical",
          wearSchedule: "Daily wear",
          replacementSchedule: s.brand === "Biofinity" ? "Monthly" : "Daily disposable",
          notes:
            "Verified family parameters from the demo optical catalog; no inventory movement implied.",
          state: "ACTIVE",
        },
      });
      record = await fittingRecordTx(tx, ctx, patientId);
      episode = record.episodes.find((e) => e.id === episodeId)!;
      const trial = episode.trials.find((t) => t.fields.eye === eye)!;
      await saveFittingTx(tx, ctx, {
        ...fittingBase,
        ...common("dispense:" + name + eye),
        kind: "DISPENSE",
        episodeId,
        version: episode.version,
        trialId: trial.id,
        trialVersion: trial.version,
        dispensedOn: shiftDay(p.anchorOn, -14),
        quantity: s.brand === "Biofinity" ? 1 : 5,
        instructions:
          "Fictional documented trial handoff; recorded instruction discussion and contact precautions. Stock posting remains separate.",
      });
      record = await fittingRecordTx(tx, ctx, patientId);
      episode = record.episodes.find((e) => e.id === episodeId)!;
      if (name !== "ava-patel") {
        await saveFittingTx(tx, ctx, {
          ...fittingBase,
          ...common("follow:" + name + eye),
          kind: "FOLLOW_UP",
          episodeId,
          version: episode.version,
          trialId: trial.id,
          trialVersion: trial.version,
          seenOn: shiftDay(p.anchorOn, -7),
          comfort: "GOOD",
          vision: "20/20",
          fit: "Centration and movement recorded as acceptable in this fictional follow-up.",
          assessment: "Selected trial retained after the authored follow-up review.",
          overRefraction: "Plano over-refraction recorded",
          outcome: "CONTINUE",
          nextFollowUpOn: shiftDay(p.anchorOn, s.followUpDays),
        });
        record = await fittingRecordTx(tx, ctx, patientId);
        episode = record.episodes.find((e) => e.id === episodeId)!;
      }
    }
    if (name !== "ava-patel") {
      const eyes = Object.fromEntries(
        ["OD", "OS"].map((eye) => {
          const t = episode.trials.find((t) => t.fields.eye === eye)!;
          const f = episode.events.find(
            (e) => e.kind === "FOLLOW_UP" && e.payload.trialId === t.id,
          )!;
          return [
            eye,
            { trialId: t.id, trialVersion: t.version, followUpId: f.id, noFollowUpReason: "" },
          ];
        }),
      );
      const parameters = Object.fromEntries(
        ["OD", "OS"].map((eye) => {
          const t = episode.trials.find((t) => t.fields.eye === eye)!;
          return [
            eye,
            Object.fromEntries(
              ["sphere", "cylinder", "axis", "add", "brand", "baseCurve", "diameter"].map((k) => [
                k,
                t.fields[k as keyof typeof t.fields],
              ]),
            ),
          ];
        }),
      );
      await finalizeFittingTx(
        tx,
        ctx,
        {
          ...common("finalize:" + name),
          patientId,
          episodeId,
          episodeVersion: episode.version,
          basisFingerprint: episode.basisFingerprint,
          eyes,
          final: {
            expiresAt: shiftDay(new Date().toISOString().slice(0, 10), 366),
            medicalReason: "",
            parameters: {
              ...parameters,
              notes: "Fictional final contact lens prescription; paper release not yet recorded.",
            },
          },
          adjustmentReason: "",
        },
        meta(name, p.anchorOn),
      );
    }
  }
  // Manual result text avoids inventing a verified/scanned outside file or live device import.
  const ctx = contexts.get("alex-morgan")!;
  const catalogs = new Map<string, string>();
  for (const [code, name, kind] of [
    ["DEMO-OCT", "OCT report review", "INTERNAL_TEST"],
    ["DEMO-VF", "Visual field review", "INTERNAL_TEST"],
    ["DEMO-CAT", "Ophthalmology opinion", "REFERRAL"],
  ]) {
    const saved = await saveOrderCatalogTx(tx, ctx, {
      ...common("catalog:" + code),
      catalogId: "",
      version: 0,
      code,
      name,
      kind,
      instructions: "Fictional software scenario; no live order transmission.",
      active: true,
    });
    catalogs.set(code, saved.id);
  }
  const monitoring = latest.get("lucas-rivera")!;
  for (const code of ["DEMO-OCT", "DEMO-VF"]) {
    const order = await createClinicalOrderTx(tx, monitoring.ctx, {
      ...common("order:" + code),
      patientId: monitoring.patientId,
      encounterId: monitoring.id,
      encounterVersion: monitoring.version,
      catalogVersionId: catalogs.get(code)!,
      eye: "OU",
      priority: "ROUTINE",
      indication:
        "Authored optic-nerve/pressure monitoring plan; clinician review remains separate.",
      instructions: "Compare with the documented clinical findings.",
      destination: "In-office testing",
      expectedOn: shiftDay(p.anchorOn, 14),
    });
    // Validate each complete native order operation before advancing it again in
    // this import transaction; deferred evidence for v1 must see the v1 row.
    await tx.$executeRawUnsafe(
      "SET CONSTRAINTS clinical_order_evidence, clinical_order_event_evidence, clinical_order_result_evidence IMMEDIATE",
    );
    await tx.$executeRawUnsafe(
      "SET CONSTRAINTS clinical_order_evidence, clinical_order_event_evidence, clinical_order_result_evidence DEFERRED",
    );
    if (code === "DEMO-OCT") {
      const source = await orderSource(tx, monitoring.ctx, monitoring.patientId, order.id);
      await mutateClinicalOrderTx(tx, monitoring.ctx, "RESULT_ADDED", {
        ...common("result:" + code),
        patientId: monitoring.patientId,
        orderId: order.id,
        version: source.order.version,
        basisFingerprint: source.basisFingerprint,
        title: "Fictional OCT report summary",
        text: "Authored demonstration report: image review is pending. This text is not a connected device result or an automated interpretation.",
        sourceLabel: "Fictional manually entered report summary",
        observedOn: shiftDay(p.anchorOn, -7),
        documentId: "",
        documentBasis: "",
      });
    }
  }
  const referral = latest.get("grace-thompson")!;
  await createReferralTx(tx, referral.ctx, {
    ...common("referral:grace"),
    patientId: referral.patientId,
    encounterId: referral.id,
    encounterVersion: referral.version,
    catalogVersionId: catalogs.get("DEMO-CAT")!,
    eye: "OU",
    priority: "ROUTINE",
    indication: "Recorded glare and reduced visual function; request an ophthalmology opinion.",
    instructions: "Review the authored examination and patient-reported functional concerns.",
    expectedOn: shiftDay(p.anchorOn, 30),
    destination: {
      name: "Cascade Ophthalmology — fictional referral",
      specialty: "Ophthalmology",
      address: "",
      phone: "(208) 555-0196",
      fax: "",
    },
    requestedRecords: "Clinical assessment and recommendations; no dispatch is asserted.",
  });
  let advanced = 0;
  for (const identity of changed) {
    const [table, id] = identity.split(":"),
      claim = oldClaims.find((c) => c.tableName === table && c.recordId === id)!;
    const after = await fp(tx, table, id);
    if (after !== expected.get(claim.id)) {
      const revision = await tx.demoRecordAdvance.count({ where: { claimId: claim.id } });
      await tx.demoRecordAdvance.create({
        data: {
          claimId: claim.id,
          datasetId: p.datasetId,
          revision: revision + 1,
          beforeFingerprint: expected.get(claim.id)!,
          afterFingerprint: after!,
          reason:
            "Automated fictional clinical pack update through native history/visit services; original claim retained.",
        },
      });
      advanced++;
    }
  }
  let created = 0;
  for (const table of tables) {
    const rows = await tx.$queryRawUnsafe<{ id: string; fingerprint: string }[]>(
      `SELECT ${quote(table === "PatientActivityLink" ? "eventId" : "id")} AS id,encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') AS fingerprint FROM ${quote(table)} t WHERE "practiceId"=$1`,
      p.practiceId,
    );
    const beforeRows = initialRows.get(table)!;
    if ([...beforeRows.keys()].some((id) => !rows.some((r) => r.id === id)))
      throw new Error("Existing clinical rows cannot be removed by an import.");
    for (const r of rows) {
      const previous = beforeRows.get(r.id);
      if (previous) {
        if (previous !== r.fingerprint)
          throw new Error("Unexpected modification of existing clinical evidence.");
        continue;
      }
      const prior = oldClaims.find((c) => c.tableName === table && c.recordId === r.id);
      if (prior) {
        if (!changed.has(table + ":" + r.id))
          throw new Error("Unexpected modification of an existing owned clinical record.");
        continue;
      }
      await tx.demoOwnedRecord.create({
        data: {
          datasetId: p.datasetId,
          tableName: table,
          recordId: r.id,
          recordKey: table === "PatientActivityLink" ? { eventId: r.id } : { id: r.id },
          scenarioKey: "longitudinal-stories",
          seedFingerprint: r.fingerprint,
          sourceReferences: json([
            {
              kind: "AUTOMATED_FICTIONAL",
              phase: "16.1D",
              packFingerprint: p.manifestFingerprint,
              humanReviewed: false,
              actualImportAt: new Date().toISOString(),
            },
          ]),
        },
      });
      created++;
    }
  }
  return { ...preview, created, advanced };
}
export async function runClinical(
  base: Env,
  pack: ClinicalPack,
  b: FoundationBundle,
  apply = false,
) {
  const { owner } = localPair(targetEnvironment(base, "demo")),
    client = makeClient(owner.toString());
  try {
    return await client.$transaction(
      (tx) => (apply ? applyClinicalTx(tx, pack, b) : inspectClinicalTx(tx, pack, b)),
      {
        timeout: 180000,
        maxWait: 10000,
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      },
    );
  } finally {
    await client.$disconnect();
  }
}

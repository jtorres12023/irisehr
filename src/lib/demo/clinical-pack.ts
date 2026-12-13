import { z } from "zod";
import { digest } from "./manifest";
import { patientRoster } from "./foundation";
import type { FoundationBundle } from "./foundation-plan";
import { shiftDay, localInstant } from "../scheduling/calendar";
import { findingsSchema, type Findings } from "../clinical";
export const clinicalPackSchema = z.strictObject({
  schemaVersion: z.literal(1),
  packId: z.string().regex(/^[a-z][a-z0-9-]{1,80}$/),
  packVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  phase: z.literal("16.1D"),
  authorship: z.literal("AUTOMATED_FICTIONAL"),
  clinicalReview: z.literal("NOT_HUMAN_REVIEWED"),
  stories: z
    .array(
      z.strictObject({
        key: z.string(),
        title: z.string(),
        complaint: z.string(),
        medical: z.string(),
        ocular: z.string(),
        family: z.string(),
        allergy: z.string(),
        problem: z.string(),
        sphereOD: z.number().min(-6).max(6),
        sphereOS: z.number().min(-6).max(6),
        cylinderOD: z.number().max(0).optional(),
        cylinderOS: z.number().max(0).optional(),
        axisOD: z.number().int().min(1).max(180).optional(),
        axisOS: z.number().int().min(1).max(180).optional(),
        add: z.string(),
        focus: z.enum([
          "REFRACTION",
          "CONTACT",
          "DIABETES",
          "MONITORING",
          "SURFACE",
          "CATARACT",
          "PEDIATRIC",
          "POSTOP",
          "NEW",
        ]),
        brand: z.string().optional(),
        medication: z.string().optional(),
        followUpDays: z.number().int().min(1).max(365),
        draft: z.boolean(),
      }),
    )
    .length(12),
});
export type ClinicalPack = z.infer<typeof clinicalPackSchema>;
export type Story = ClinicalPack["stories"][number];
export function validateClinicalPack(value: unknown) {
  const p = clinicalPackSchema.parse(value);
  if (
    new Set(p.stories.map((s) => s.key)).size !== 12 ||
    p.stories.some((s) => !patientRoster().some((r) => r.key === s.key))
  )
    throw new Error("Clinical stories must reference distinct authored patients.");
  for (const s of p.stories) {
    for (const eye of ["OD", "OS"] as const)
      if (s[`cylinder${eye}`] && !s[`axis${eye}`]) throw new Error("Cylinder requires an axis.");
    if (
      s.focus === "CONTACT" &&
      !["Biofinity", "MyDay toric", "MyDay daily disposable"].includes(s.brand || "")
    )
      throw new Error("Contact story must match the verified catalog subset.");
  }
  return p;
}
export function clinicalStories(p: ClinicalPack): Story[] {
  return patientRoster().map(
    (patient, i) =>
      p.stories.find((s) => s.key === patient.key) || {
        key: patient.key,
        title: [
          "Routine spectacle review",
          "Reading and screen-work review",
          "Distance prescription review",
          "Annual ocular health review",
        ][i % 4],
        complaint: [
          `Requests a spectacle update for driving and outdoor activities.`,
          `Reports reading fatigue after sustained desk work.`,
          `Current distance spectacles are less clear late in the day.`,
          `Attends a routine examination and reports no acute visual change.`,
        ][i % 4],
        medical: [
          "No chronic systemic conditions reported.",
          "Patient reports stable hypertension managed outside this practice; medication names not supplied.",
          "Patient reports seasonal allergy symptoms; no other conditions volunteered.",
          "Medical history is incomplete; patient will bring details to the next visit.",
        ][i % 4],
        ocular: [
          "Spectacle wearer; no surgery reported.",
          "Uses spectacles mainly for distance tasks; no prior contact lens fitting reported.",
          "Prior prescriptions from another practice are unavailable.",
        ][i % 3],
        family:
          i % 3 === 0
            ? "Patient unsure of family ocular history."
            : "Relative wears spectacles; no additional family eye history supplied.",
        allergy: i % 4 === 0 ? "UNKNOWN" : "NONE",
        problem: "Refractive symptoms, both eyes",
        sphereOD: -(0.5 + (i % 6) * 0.25),
        sphereOS: -(0.75 + (i % 6) * 0.25),
        add: Number(patient.dob.slice(0, 4)) <= 1978 && i % 2 === 0 ? "1.50" : "",
        focus: "REFRACTION",
        followUpDays: 365,
        draft: false,
      },
  );
}
export function clinicalPlan(p: ClinicalPack, b: FoundationBundle) {
  const rows = clinicalStories(p),
    fingerprint = digest({
      pack: p,
      stories: rows,
      visits: rows.map((s) =>
        visitDates(s, p, b.plan.anchorOn).map((day, i) => storyFindings(s, day, i)),
      ),
    }),
    id =
      "clinical-" +
      digest({
        foundation: b.plan.datasetId,
        pack: p.packId,
        version: p.packVersion,
        fingerprint,
      }).slice(0, 28);
  return {
    datasetId: id,
    packId: p.packId,
    packVersion: p.packVersion,
    foundationDatasetId: b.plan.datasetId,
    foundationFingerprint: b.plan.manifestFingerprint,
    environmentFingerprint: b.plan.environmentFingerprint,
    snapshotId: b.plan.snapshotId,
    mode: b.plan.mode,
    anchorOn: b.plan.anchorOn,
    manifestFingerprint: fingerprint,
    target: b.plan.target,
    practiceId: String(
      b.records.find((r) => r.table === "Practice" && r.key === "meadow-vision")!.data.id,
    ),
    patients: rows.length,
    historySections: rows.length * 6,
    signedVisits: rows.reduce(
      (n, s) => n + (s.focus === "NEW" ? 0 : p.stories.some((x) => x.key === s.key) ? 3 : 2),
      0,
    ),
    draftVisits: rows.filter((s) => s.draft).length,
    willDelete: false,
    willOverwriteManualEdits: false,
    authorship: p.authorship,
  };
}
export type ClinicalPlan = ReturnType<typeof clinicalPlan>;
export function visitDates(s: Story, p: ClinicalPack, anchor: string) {
  return s.focus === "NEW"
    ? []
    : (p.stories.some((x) => x.key === s.key) ? [-690, -350, -21] : [-550, -90]).map((offset) =>
        shiftDay(anchor, offset),
      );
}
export function storyFindings(s: Story, day: string, index: number, draft = false): Findings {
  const near = s.add ? "J2" : "J1+",
    f: Findings = {
      measuredAt: localInstant(day + "T10:00", "America/Boise").toISOString(),
      complaint: s.complaint,
      history: s.medical + " " + s.ocular,
      cylinderConvention: "MINUS",
      binocular:
        s.focus === "NEW" ? "Not assessed" : "No diplopia reported; binocular symptoms reviewed.",
      dilation:
        s.focus === "CONTACT"
          ? "Deferred at this focused contact lens follow-up; prior ocular health review retained."
          : s.focus === "NEW"
            ? "Not assessed"
            : "Dilated fundus assessment recorded in this fictional encounter.",
      assessment: s.problem,
      plan:
        s.focus === "MONITORING"
          ? "Review serial pressure/optic-nerve findings and the requested imaging; no diagnosis is inferred automatically."
          : s.focus === "CATARACT"
            ? "Discuss reported functional symptoms and refer for an ophthalmology opinion."
            : s.focus === "CONTACT"
              ? "Review the recorded trial, comfort and vision; final contact prescription and delivery remain separate actions."
              : "Review the findings and spectacle needs with the patient; retain the dated follow-up plan.",
    };
  for (const eye of ["OD", "OS"] as const) {
    f["vaDistance" + eye] = s.focus === "CATARACT" ? (eye === "OS" ? "20/40" : "20/30") : "20/20";
    f["vaNear" + eye] = near;
    f["sphere" + eye] = Number(s[`sphere${eye}`] - (draft ? 0 : (2 - index) * -0.25)).toFixed(2);
    f["cylinder" + eye] = String(s[`cylinder${eye}`] || "0.00");
    f["axis" + eye] = s[`axis${eye}`] ? String(s[`axis${eye}`]) : "";
    f["add" + eye] = s.add;
    f["iop" + eye] = String(
      s.focus === "MONITORING"
        ? 19 + index + (eye === "OS" ? 1 : 0)
        : 14 + index + (eye === "OS" ? 1 : 0),
    );
    f["kFlat" + eye] = eye === "OD" ? "43.00" : "43.25";
    f["kSteep" + eye] = eye === "OD" ? "43.75" : "44.00";
    f["pupils" + eye] = "Round and reactive; no afferent defect recorded";
    f["motility" + eye] = "Full movement recorded";
    f["fields" + eye] = "Confrontation assessment recorded as full";
    f["anterior" + eye] =
      s.focus === "SURFACE"
        ? "Mild ocular surface staining recorded"
        : s.focus === "CATARACT"
          ? "Lens opacity noted"
          : s.focus === "POSTOP"
            ? "Intraocular lens present"
            : "No anterior abnormality documented in this example";
    f["posterior" + eye] =
      s.focus === "CONTACT"
        ? "Not reassessed at this focused visit"
        : s.focus === "MONITORING"
          ? "Optic-disc asymmetry recorded; imaging review pending"
          : s.focus === "DIABETES"
            ? "No retinopathy documented in this fictional dilated assessment"
            : "No posterior abnormality documented in this example";
  }
  f.iopMethod = "Goldmann applanation";
  if (s.focus === "CONTACT") {
    f.trials = s.brand + "; recorded parameters retained in the fitting episode.";
    f.fit = "Centration and movement documented in the fitting follow-up.";
    f.overRefraction = "Eye-specific follow-up recorded separately.";
  }
  if (draft) {
    for (const key of ["assessment", "plan", "dilation", "binocular"]) delete f[key];
    for (const key of Object.keys(f))
      if (/^(pupils|motility|fields|anterior|posterior|iop|kFlat|kSteep)/.test(key)) delete f[key];
  }
  if (draft && s.focus === "NEW")
    return findingsSchema.parse({
      measuredAt: f.measuredAt,
      complaint: s.complaint,
      history: s.medical + " " + s.ocular,
    });
  return findingsSchema.parse(f);
}

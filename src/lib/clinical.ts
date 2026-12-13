import { z } from "zod";

export const templates = {
  COMPREHENSIVE: "Comprehensive exam",
  CONTACT_LENS: "Contact lens fitting / follow-up",
  PROBLEM: "Problem visit",
} as const;
export const bilateralFields = [
  { key: "vaDistance", label: "Distance visual acuity", unit: "Snellen", placeholder: "20/20" },
  { key: "vaNear", label: "Near visual acuity", unit: "notation", placeholder: "J1+" },
  { key: "sphere", label: "Manifest sphere", unit: "D", placeholder: "−1.25" },
  { key: "cylinder", label: "Manifest cylinder", unit: "D", placeholder: "−0.50" },
  { key: "axis", label: "Manifest axis", unit: "°", placeholder: "180" },
  { key: "add", label: "Near add", unit: "D", placeholder: "+2.00" },
  { key: "iop", label: "Intraocular pressure", unit: "mmHg", placeholder: "16" },
  { key: "kFlat", label: "K flat", unit: "D", placeholder: "43.00" },
  { key: "kSteep", label: "K steep", unit: "D", placeholder: "44.00" },
  { key: "pupils", label: "Pupils", unit: "finding", placeholder: "Not assessed" },
  { key: "motility", label: "Ocular motility", unit: "finding", placeholder: "Not assessed" },
  { key: "fields", label: "Confrontation fields", unit: "finding", placeholder: "Not assessed" },
  { key: "anterior", label: "Anterior segment", unit: "finding", placeholder: "Not assessed" },
  { key: "posterior", label: "Posterior segment", unit: "finding", placeholder: "Not assessed" },
] as const;
// Presentation groups retain the same finding keys and validation contract.
export const examFindingGroups = [
  { id: "vision", label: "Visual acuity", fields: bilateralFields.slice(0, 2) },
  {
    id: "refraction",
    label: "Refraction & keratometry",
    fields: [...bilateralFields.slice(2, 6), ...bilateralFields.slice(7, 9)],
  },
  {
    id: "ocular-health",
    label: "Ocular health",
    fields: [bilateralFields[6], ...bilateralFields.slice(9)],
  },
];
export const noteFields = [
  {
    key: "complaint",
    label: "Chief complaint",
    placeholder: "Patient's reason for today's visit…",
  },
  {
    key: "history",
    label: "History & review of systems",
    placeholder: "Relevant history, symptoms, and pertinent negatives…",
  },
  { key: "binocular", label: "Binocular vision", placeholder: "Not assessed" },
  {
    key: "dilation",
    label: "Dilation",
    placeholder: "Status, agents, time, consent, or reason deferred…",
  },
  { key: "assessment", label: "Assessment", placeholder: "Clinical assessment and laterality…" },
  {
    key: "plan",
    label: "Plan & follow-up",
    placeholder: "Management, counseling, referral, and follow-up…",
  },
] as const;
export const contactFields = [
  { key: "trials", label: "Trial lenses", placeholder: "Brand, eye, power, base curve, diameter…" },
  {
    key: "fit",
    label: "Fit assessment",
    placeholder: "Centration, movement, comfort, and vision…",
  },
  { key: "overRefraction", label: "Over-refraction", placeholder: "Eye-specific findings…" },
] as const;
const findingKeys = [
  ...bilateralFields.flatMap((f) => [`${f.key}OD`, `${f.key}OS`]),
  ...noteFields.map((f) => f.key),
  ...contactFields.map((f) => f.key),
  "cylinderConvention",
  "iopMethod",
  "measuredAt",
];
export const findingsSchema = z
  .record(z.string(), z.string().max(10000))
  .superRefine((data, ctx) => {
    if (data.cylinderConvention && !["PLUS", "MINUS"].includes(data.cylinderConvention))
      ctx.addIssue({code:"custom", message:"Choose plus or minus cylinder."});
    if (data.cylinderConvention) for (const eye of ["OD", "OS"]) {
      const c = Number(data[`cylinder${eye}`]?.replace("−", "-"));
      if ((data.cylinderConvention === "PLUS" && c < 0) || (data.cylinderConvention === "MINUS" && c > 0))
        ctx.addIssue({code:"custom", message:`${eye}: cylinder sign conflicts with the selected convention.`});
    }
    for (const key of Object.keys(data))
      if (!findingKeys.includes(key))
        ctx.addIssue({ code: "custom", message: "Unknown clinical field.", path: [key] });
    for (const eye of ["OD", "OS"]) {
      for (const key of ["sphere", "cylinder", "add", "iop", "kFlat", "kSteep", "axis"]) {
        const value = data[`${key}${eye}`]?.trim();
        if (!value || ["Not assessed", "Unknown"].includes(value)) continue;
        const numeric = Number(value.replace("−", "-"));
        if (
          !Number.isFinite(numeric) ||
          (key === "axis" && (!Number.isInteger(numeric) || numeric < 0 || numeric > 180)) ||
          (key === "iop" && numeric < 0)
        ) {
          ctx.addIssue({
            code: "custom",
            path: [`${key}${eye}`],
            message: `Check ${key} ${eye}; enter a number, Unknown, or Not assessed.`,
          });
        }
      }
    }
    if ((data.iopOD?.trim() || data.iopOS?.trim()) && !data.iopMethod?.trim())
      ctx.addIssue({
        code: "custom",
        message: "Record the IOP measurement method.",
        path: ["iopMethod"],
      });
    if (!data.measuredAt || !Number.isFinite(Date.parse(data.measuredAt)))
      ctx.addIssue({
        code: "custom",
        message: "Record a valid measurement time.",
        path: ["measuredAt"],
      });
  });
export const patientSchema = z.object({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  dateOfBirth: z.iso
    .date()
    .refine(
      (s) => s >= "1900-01-01" && s <= new Date().toISOString().slice(0, 10),
      "Enter a valid date of birth.",
    ),
  phone: z.string().max(50),
  email: z.union([z.email(), z.literal("")]),
  guardian: z.string().max(300),
  insurance: z.string().max(500),
  allergies: z.string().max(5000),
  medications: z.string().max(5000),
  medicalHistory: z.string().max(10000),
  ocularHistory: z.string().max(10000),
});
const power = z
  .string()
  .trim()
  .refine(
    (s) =>
      s !== "" &&
      Number.isFinite(Number(s.replace("−", "-"))) &&
      Math.abs(Number(s.replace("−", "-"))) <= 40,
    "Enter a valid dioptric power (−40 to +40).",
  );
const eyeRx = z
  .object({
    sphere: power,
    cylinder: z.string().trim().max(20),
    axis: z.string().trim().max(3),
    add: z.string().trim().max(20),
    brand: z.string().trim().max(200),
    baseCurve: z.string().trim().max(20),
    diameter: z.string().trim().max(20),
  })
  .superRefine((rx, ctx) => {
    if (rx.cylinder && !Number.isFinite(Number(rx.cylinder.replace("−", "-"))))
      ctx.addIssue({ code: "custom", message: "Cylinder must be numeric." });
    if (rx.add && !Number.isFinite(Number(rx.add.replace("−", "-"))))
      ctx.addIssue({ code: "custom", message: "Add must be numeric." });
    if (rx.axis && (!/^\d+$/.test(rx.axis) || Number(rx.axis) < 1 || Number(rx.axis) > 180))
      ctx.addIssue({ code: "custom", message: "Axis must be between 1 and 180." });
    if (rx.cylinder && Number(rx.cylinder.replace("−", "-")) !== 0 && !rx.axis)
      ctx.addIssue({ code: "custom", message: "Axis is required when cylinder is prescribed." });
  });
export const prescriptionSchema = z
  .object({
    kind: z.enum(["SPECTACLE", "CONTACT_LENS"]),
    patientId: z.string().min(1),
    expiresAt: z.iso.date(),
    medicalReason: z.string().max(3000),
    parameters: z.object({ OD: eyeRx, OS: eyeRx, notes: z.string().max(3000) }),
  })
  .superRefine((rx, ctx) => {
    const today = new Date().toISOString().slice(0, 10);
    if (rx.expiresAt <= today)
      ctx.addIssue({ code: "custom", message: "Expiration must be in the future." });
    if (rx.kind === "CONTACT_LENS") {
      const yearLater = new Date();
      yearLater.setUTCFullYear(yearLater.getUTCFullYear() + 1);
      if (rx.expiresAt < yearLater.toISOString().slice(0, 10) && !rx.medicalReason.trim())
        ctx.addIssue({
          code: "custom",
          message:
            "A medical reason is required for a contact lens prescription shorter than one year.",
        });
      for (const eye of ["OD", "OS"] as const) {
        const p = rx.parameters[eye];
        if (
          !p.brand ||
          !p.baseCurve ||
          !p.diameter ||
          !Number.isFinite(Number(p.baseCurve)) ||
          !Number.isFinite(Number(p.diameter)) ||
          Number(p.baseCurve) <= 0 ||
          Number(p.diameter) <= 0
        )
          ctx.addIssue({
            code: "custom",
            message: `${eye}: enter lens brand, positive base curve, and diameter.`,
          });
      }
    }
  });
export type Findings = Record<string, string>;
export type Result = { ok?: boolean; error?: string; id?: string; version?: number };
export function errorMessage(error: unknown) {
  if (error instanceof z.ZodError)
    return error.issues
      .map((i) => i.message)
      .slice(0, 3)
      .join(" ");
  if (
    error instanceof Error &&
    !error.constructor.name.startsWith("Prisma") &&
    !error.message.toLowerCase().includes("prisma") &&
    !error.message.toLowerCase().includes("database")
  )
    return error.message;
  return "The change could not be saved. Please try again.";
}

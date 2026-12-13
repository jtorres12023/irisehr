import { z } from "zod";
import { daySchema } from "../scheduling/calendar";
export const coverageKinds = ["MEDICAL", "VISION"] as const;
export const benefitCategories = [
  "EXAM",
  "MEDICAL_VISIT",
  "MATERIALS",
  "CONTACT_LENSES",
  "OTHER",
] as const;
export const benefitLabels: Record<string, string> = {
  EXAM: "Routine exam",
  MEDICAL_VISIT: "Medical visit",
  MATERIALS: "Glasses / materials",
  CONTACT_LENSES: "Contact lenses",
  OTHER: "Other",
};
export const insuranceStatuses = ["UNKNOWN", "POLICIES", "SELF_PAY", "NONE_REPORTED"] as const;
const optionalDay = z.union([daySchema, z.literal("")]);
const text = (max: number) => z.string().trim().max(max);
export const policySchema = z
  .strictObject({
    kind: z.enum(coverageKinds),
    payerName: text(150).min(1, "Enter the payer name."),
    payerId: text(100),
    planName: text(150),
    memberId: text(100),
    groupNumber: text(100),
    priority: z.number().int().min(1).max(3),
    relationship: z.enum(["SELF", "SPOUSE", "CHILD", "OTHER"]),
    subscriberFirstName: text(100),
    subscriberLastName: text(100),
    subscriberDob: optionalDay,
    effectiveFrom: optionalDay,
    effectiveThrough: optionalDay,
    recordStatus: z.enum(["CURRENT", "ARCHIVED"]),
    payerPhone: text(50),
    notes: text(3000),
  })
  .superRefine((p, ctx) => {
    if (p.effectiveFrom && p.effectiveThrough && p.effectiveThrough < p.effectiveFrom)
      ctx.addIssue({ code: "custom", message: "Coverage end must follow its effective date." });
    if (
      p.relationship !== "SELF" &&
      (!p.subscriberFirstName || !p.subscriberLastName || !p.subscriberDob)
    )
      ctx.addIssue({ code: "custom", message: "Record the subscriber’s name and date of birth." });
    if (p.subscriberDob && p.subscriberDob > new Date().toISOString().slice(0, 10))
      ctx.addIssue({ code: "custom", message: "Subscriber DOB cannot be in the future." });
  });
const money = z.union([
  z.literal(""),
  z
    .string()
    .regex(
      /^\d{1,8}(?:\.\d{1,2})?$/,
      "Enter a nonnegative amount with up to two decimal places, or leave unknown values blank.",
    ),
]);
export const benefitsSchema = z.strictObject({
  copay: money,
  deductibleRemaining: money,
  allowance: money,
  coinsurancePercent: z.union([
    z.literal(""),
    z
      .string()
      .regex(/^\d{1,3}(?:\.\d{1,2})?$/)
      .refine((v) => Number(v) <= 100, "Coinsurance must be between 0 and 100%."),
  ]),
  notes: text(3000),
  currency: z.literal("USD"),
});
const evidenceBase = {
  providerId: z.string().min(1),
  locationId: z.string().min(1),
  checkedOn: daySchema,
  method: z.enum(["PORTAL", "PHONE", "DOCUMENT"]),
  reference: text(300).min(1, "Record the portal report, call reference, or document reference."),
  notes: text(3000),
};
export const verificationSchema = z
  .strictObject({
    ...evidenceBase,
    method: z.enum(["PORTAL", "PHONE", "DOCUMENT", "ELIGIBILITY"]),
    environment: z.enum(["SANDBOX", "LIVE"]).optional(),
    eligibilityResultId: z.string().min(1).max(200).optional(),
    kind: z.literal("VERIFICATION"),
    serviceDate: daySchema,
    category: z.enum(benefitCategories),
    status: z.enum(["ACTIVE", "INACTIVE", "UNABLE_TO_VERIFY", "UNKNOWN"]),
    benefits: benefitsSchema,
  })
  .superRefine((v, ctx) => {
    if (
      v.method === "ELIGIBILITY"
        ? !v.environment || !v.eligibilityResultId
        : v.environment !== undefined || v.eligibilityResultId !== undefined
    )
      ctx.addIssue({
        code: "custom",
        message: "Eligibility provenance must come from a reviewed eligibility result.",
      });
  });
export const authorizationSchema = z
  .strictObject({
    ...evidenceBase,
    kind: z.literal("AUTHORIZATION"),
    number: text(120),
    status: z.enum(["APPROVED", "PENDING", "DENIED", "CANCELLED"]),
    validFrom: optionalDay,
    validThrough: optionalDay,
    categories: z
      .array(z.enum(benefitCategories))
      .min(1)
      .max(5)
      .refine((v) => new Set(v).size === v.length),
  })
  .superRefine((a, ctx) => {
    if (a.status === "APPROVED" && (!a.number || !a.validFrom || !a.validThrough))
      ctx.addIssue({
        code: "custom",
        message: "An approved authorization needs its number and validity dates.",
      });
    if (a.validFrom && a.validThrough && a.validFrom > a.validThrough)
      ctx.addIssue({ code: "custom", message: "Authorization expiry must follow its start date." });
  });
export const evidenceSchema = z.union([
  verificationSchema,
  authorizationSchema,
  z.strictObject({ kind: z.literal("VOID"), reason: text(1000).min(3) }),
]);
export const requirementsSchema = z.strictObject({
  kind: z.enum(["UNSPECIFIED", ...coverageKinds]),
  category: z.enum(benefitCategories),
  authorizationRequired: z.boolean(),
});
export const defaultRequirements = {
  kind: "UNSPECIFIED",
  category: "EXAM",
  authorizationRequired: false,
} as const;
export type PolicyData = z.infer<typeof policySchema>;
export type EvidenceData = z.infer<typeof evidenceSchema>;
export type Requirements = z.infer<typeof requirementsSchema>;
export type PolicyView = { id: string; version: number; data: PolicyData; updatedAt: string };
export type EvidenceView = {
  id: string;
  policyId: string;
  policyVersion: number;
  demographicsVersion: number;
  workspaceVersion: number;
  kind: string;
  payload: EvidenceData;
  supersedesId: string | null;
  documentIds: string[];
  actorName: string;
  createdAt: string;
};
export type InsuranceDocument = {
  id: string;
  name: string;
  status: string;
  insurancePurpose: string | null;
  insurancePolicyId: string | null;
  createdAt: string;
};
export type InsuranceData = {
  patient: {
    id: string;
    firstName: string;
    lastName: string;
    mrn: string;
    dateOfBirth: string;
    demographicsVersion: number;
    insuranceStatus: string;
    insuranceVersion: number;
    insurance: string;
  };
  eligibilityRequests: import("../eligibility/contract").EligibilityView[];
  policies: PolicyView[];
  evidence: EvidenceView[];
  documents: InsuranceDocument[];
  revisions: {
    id: string;
    workspaceVersion: number;
    before: unknown;
    after: unknown;
    actorName: string;
    createdAt: string;
  }[];
  providers: { id: string; name: string }[];
  locations: { id: string; name: string }[];
  appointment: {
    id: string;
    startsAt: string;
    providerId: string;
    locationId: string;
    requirements: Requirements;
  } | null;
};
export function policyApplies(p: PolicyData, date: string) {
  return (
    p.recordStatus === "CURRENT" &&
    (!p.effectiveFrom || p.effectiveFrom <= date) &&
    (!p.effectiveThrough || p.effectiveThrough >= date)
  );
}
export function activeEvidence(evidence: EvidenceView[]) {
  const superseded = new Set(evidence.map((e) => e.supersedesId).filter(Boolean));
  return evidence.filter((e) => e.kind !== "VOID" && !superseded.has(e.id));
}
export type InsuranceReadiness = { code: string; label: string; tasks: string[]; ready: boolean };
export function insuranceReadiness(
  patient: Pick<InsuranceData["patient"], "insuranceStatus" | "demographicsVersion">,
  policies: PolicyView[],
  evidence: EvidenceView[],
  date: string,
  input: unknown = defaultRequirements,
  scope?: { providerId: string; locationId: string },
): InsuranceReadiness {
  const requirements = requirementsSchema.parse(input),
    tasks: string[] = [];
  if (patient.insuranceStatus === "SELF_PAY")
    return { code: "SELF_PAY", label: "Self-pay recorded", tasks: [], ready: true };
  if (patient.insuranceStatus === "NONE_REPORTED")
    return { code: "NONE_REPORTED", label: "No insurance reported", tasks: [], ready: true };
  const applicable = policies.filter((p) => policyApplies(p.data, date));
  if (!applicable.length)
    return {
      code: "DETAILS_MISSING",
      label: "Insurance details missing",
      tasks: [
        "Record coverage for this service date or an explicit self-pay / no-insurance choice.",
      ],
      ready: false,
    };
  if (requirements.kind === "UNSPECIFIED")
    return {
      code: "COVERAGE_REVIEW",
      label: "Coverage choice needed",
      tasks: ["Select medical or vision coverage and the benefit category for this appointment."],
      ready: false,
    };
  const candidates = applicable
    .filter((p) => p.data.kind === requirements.kind)
    .sort((a, b) => a.data.priority - b.data.priority);
  if (!candidates.length)
    return {
      code: "DETAILS_MISSING",
      label: `${requirements.kind === "VISION" ? "Vision" : "Medical"} coverage missing`,
      tasks: ["Record the selected coverage for this service date."],
      ready: false,
    };
  const primary = candidates[0];
  if (!primary.data.memberId) tasks.push("Record the member / subscriber ID.");
  if (!primary.data.planName) tasks.push("Record the plan name.");
  if (tasks.length)
    return { code: "DETAILS_MISSING", label: "Insurance details missing", tasks, ready: false };
  const current = activeEvidence(evidence).filter(
    (e) =>
      !(e.payload.kind === "VERIFICATION" && e.payload.environment === "SANDBOX") &&
      e.policyId === primary.id &&
      e.policyVersion === primary.version &&
      e.demographicsVersion === patient.demographicsVersion &&
      (!scope ||
        (e.payload.kind !== "VOID" &&
          e.payload.providerId === scope.providerId &&
          e.payload.locationId === scope.locationId)),
  );
  const checks = current
    .filter(
      (e) =>
        e.payload.kind === "VERIFICATION" &&
        e.payload.serviceDate === date &&
        e.payload.category === requirements.category,
    )
    .sort((a, b) => b.workspaceVersion - a.workspaceVersion);
  const check = checks[0]?.payload;
  if (!check || check.kind !== "VERIFICATION")
    tasks.push(
      "Verify benefits for this service date and benefit category. Coverage or patient changes require a new review.",
    );
  else if (check.status !== "ACTIVE")
    tasks.push(
      `Resolve the reported ${check.status.toLowerCase().replaceAll("_", " ")} verification result.`,
    );
  const authorized = current.some(
    (e) =>
      e.payload.kind === "AUTHORIZATION" &&
      e.payload.status === "APPROVED" &&
      e.payload.validFrom <= date &&
      e.payload.validThrough >= date &&
      e.payload.categories.includes(requirements.category),
  );
  if (requirements.authorizationRequired && !authorized)
    tasks.push("Record an approved authorization covering this date and benefit category.");
  return {
    code: tasks.length ? (check ? "FOLLOW_UP" : "VERIFICATION_NEEDED") : "VERIFIED",
    label: tasks.length
      ? check
        ? "Insurance follow-up"
        : "Verification needed"
      : requirements.authorizationRequired
        ? "Benefits checked · authorization on file"
        : "Benefits checked",
    tasks,
    ready: !tasks.length,
  };
}
export const blankPolicy: PolicyData = {
  kind: "VISION",
  payerName: "",
  payerId: "",
  planName: "",
  memberId: "",
  groupNumber: "",
  priority: 1,
  relationship: "SELF",
  subscriberFirstName: "",
  subscriberLastName: "",
  subscriberDob: "",
  effectiveFrom: "",
  effectiveThrough: "",
  recordStatus: "CURRENT",
  payerPhone: "",
  notes: "",
};

export function insuranceRevisionChanges(before: unknown, after: unknown) {
  const b = (before || {}) as Record<string, unknown>,
    a = (after || {}) as Record<string, unknown>;
  const labels: Record<string, string> = {
    kind: "Coverage type",
    payerName: "Payer",
    payerId: "Payer routing ID",
    planName: "Plan",
    memberId: "Member ID",
    groupNumber: "Group",
    priority: "Billing priority",
    relationship: "Subscriber relationship",
    subscriberFirstName: "Subscriber first name",
    subscriberLastName: "Subscriber last name",
    subscriberDob: "Subscriber DOB",
    effectiveFrom: "Effective from",
    effectiveThrough: "Effective through",
    recordStatus: "Policy record status",
    payerPhone: "Payer phone",
    notes: "Policy notes",
    category: "Benefit category",
    authorizationRequired: "Authorization required",
  };
  const rows: { label: string; before: string; after: string }[] = [];
  const format = (v: unknown) =>
    v === undefined || v === null || v === ""
      ? "Not recorded"
      : typeof v === "boolean"
        ? v
          ? "Yes"
          : "No"
        : String(v);
  if (b.insuranceStatus !== a.insuranceStatus)
    rows.push({
      label: "Insurance choice",
      before: format(b.insuranceStatus),
      after: format(a.insuranceStatus),
    });
  for (const group of ["policy", "requirements"]) {
    const old = (b[group] || {}) as Record<string, unknown>,
      next = (a[group] || {}) as Record<string, unknown>;
    for (const key of new Set([...Object.keys(old), ...Object.keys(next)])) {
      if (format(old[key]) !== format(next[key]))
        rows.push({
          label: labels[key] || key,
          before: format(old[key]),
          after: format(next[key]),
        });
    }
  }
  if (a.note)
    rows.push({ label: "Reason / caller confirmation", before: "—", after: String(a.note) });
  return rows;
}

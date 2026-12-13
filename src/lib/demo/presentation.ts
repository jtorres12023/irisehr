import { daySchema, shiftDay } from "../scheduling/calendar";
import { can, type Context, type Permission } from "../auth";
export const defaultDemoDay = "2026-12-02";
export function demoDateContext(anchor: string, today: string) {
  daySchema.parse(anchor);
  daySchema.parse(today);
  const daysFromAnchor = Math.round(
    (Date.parse(today + "T12:00Z") - Date.parse(anchor + "T12:00Z")) / 86400000,
  );
  return {
    anchor,
    today,
    daysFromAnchor,
    isSampleDay: daysFromAnchor === 0,
    scheduleThrough: shiftDay(anchor, 89),
    staffFrom: shiftDay(anchor, -2),
    staffThrough: shiftDay(anchor, 11),
    timeFrom: shiftDay(anchor, -16),
    timeThrough: shiftDay(anchor, -10),
    dateStatus:
      daysFromAnchor < 0
        ? "FUTURE_SNAPSHOT"
        : daysFromAnchor > 89
          ? "CALENDAR_WINDOW_ELAPSED"
          : daysFromAnchor === 0
            ? "SAMPLE_DAY"
            : "FROZEN_HISTORY",
    rewritesHistory: false,
  };
}
type Link = { label: string; href: string };
const domains: { title: string; permission: Permission; links: Link[] }[] = [
  {
    title: "Appointments and reception",
    permission: "schedule",
    links: [
      { label: "Calendar and open slots", href: "/schedule" },
      { label: "Work queues", href: "/work?scope=TEAM" },
      { label: "Recalls and waitlist", href: "/recalls" },
      { label: "New patient registration", href: "/patients/new" },
    ],
  },
  {
    title: "Clinical work",
    permission: "readChart",
    links: [
      { label: "Patient charts", href: "/patients" },
      { label: "Orders and results", href: "/orders" },
      { label: "Instrument inbox", href: "/imports" },
      { label: "Referrals", href: "/referrals" },
      { label: "Intake reconciliation", href: "/intake" },
      { label: "Clinical conversations", href: "/clinical-messages" },
      { label: "Consent review", href: "/clinical-consents" },
    ],
  },
  {
    title: "Dispensing and accounts",
    permission: "billing",
    links: [
      { label: "Optical orders", href: "/optical" },
      { label: "Patient accounts", href: "/billing" },
      { label: "Collections and statements", href: "/collections" },
      { label: "Prescription handoffs", href: "/prescriptions/releases" },
    ],
  },
  {
    title: "Coverage and payer simulations",
    permission: "insurance",
    links: [
      { label: "Insurance preparation", href: "/insurance" },
      { label: "Claims", href: "/claims" },
      { label: "Remittances", href: "/remittances" },
    ],
  },
  {
    title: "Products and stock",
    permission: "inventoryRead",
    links: [
      { label: "Frame and contact lens catalog", href: "/inventory" },
      { label: "Purchasing and receipts", href: "/inventory/purchasing" },
      { label: "Stock reports", href: "/inventory/reporting" },
    ],
  },
  {
    title: "Saved reports",
    permission: "reports",
    links: [{ label: "My saved reports", href: "/reports" }],
  },
  {
    title: "Accounting and recorded costs",
    permission: "accounting",
    links: [
      { label: "Journals and mappings", href: "/accounting" },
      { label: "Recorded-cost valuation", href: "/inventory/valuation" },
      { label: "Reconciliation", href: "/accounting/reconciliation" },
      { label: "Period snapshots", href: "/accounting/periods" },
    ],
  },
  {
    title: "Practice configuration",
    permission: "settings",
    links: [
      { label: "Practice settings", href: "/settings" },
      { label: "Service and fee catalog", href: "/billing/catalog" },
      { label: "Consent forms", href: "/settings/consent-forms" },
      { label: "Messaging guidance", href: "/settings/clinical-messaging" },
      { label: "Connection setup", href: "/settings/integrations" },
      { label: "Audit history", href: "/audit" },
    ],
  },
];
export function demoGuideSections(ctx: Context, timekeepingManager = false) {
  const sections = domains
    .filter((d) => can(ctx, d.permission))
    .map((d) => ({ title: d.title, links: d.links }));
  sections.push({
    title: "Staff and time",
    links: [
      ...(can(ctx, "patients") ? [{ label: "Staff coverage", href: "/staff" }] : []),
      { label: "My time clock", href: "/time-clock" },
      { label: "My timesheets", href: "/timesheets" },
      ...(timekeepingManager
        ? [
            { label: "Timekeeping review", href: "/timekeeping" },
            { label: "Paid-time designations", href: "/timekeeping/pay-time" },
            { label: "Approved time exports", href: "/timekeeping/reports" },
          ]
        : []),
    ],
  });
  return sections;
}
export const featuredWalkthroughs = [
  {
    mrn: "MV-1001",
    clinical: "Spectacle history and signed evidence",
    operations: "Delivered frame and lenses; paper handoff",
  },
  {
    mrn: "MV-1002",
    clinical: "Finalized spherical contact lens fitting",
    operations: "OD retail pack ready; denied remittance follow-up",
  },
  {
    mrn: "MV-1003",
    clinical: "Toric fitting and eye-specific parameters",
    operations: "OD pack ordered; rejected claim simulation",
  },
  {
    mrn: "MV-1004",
    clinical: "Reported systemic history and follow-up",
    operations: "Settled remittance simulation and account history",
  },
  {
    mrn: "MV-1005",
    clinical: "First-time lens trial awaiting follow-up",
    operations: "Unapplied credit and trial-pack usage",
  },
  {
    mrn: "MV-1006",
    clinical: "Monitoring orders and an unreviewed result",
    operations: "Uncertain submission awaiting reconciliation",
  },
  {
    mrn: "MV-1007",
    clinical: "Symptom history, clarification and nonurgent conversation",
    operations: "Partial receipt and payment arrangement",
  },
  {
    mrn: "MV-1008",
    clinical: "Open outside referral",
    operations: "Adjustment and saved paper statement",
  },
  {
    mrn: "MV-1009",
    clinical: "Pediatric history and parent contact",
    operations: "Paid office visit and unissued optical quote",
  },
  {
    mrn: "MV-1010",
    clinical: "Reported prior surgery with unknown exact date",
    operations: "Returned optical order with restored stock",
  },
  {
    mrn: "MV-1011",
    clinical: "Pending clinical plan after scheduling handoff",
    operations: "Receipt correction and earlier waitlist booking",
  },
  {
    mrn: "MV-1012",
    clinical: "Incomplete new-patient intake; no invented measurements",
    operations: "New registration and adult portal access",
  },
];

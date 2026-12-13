import { operationsDefinitions } from "./operations-definitions";
import { financialDefinitions } from "./financial-definitions";
import type { Permission } from "../auth";
export type MetricDefinition = {
  id: string;
  version: number;
  label: string;
  domain: string;
  unit: string;
  permission: Permission;
  state: "available" | "planned";
  phase: string;
  basis: "instant" | "date" | "cutoff" | "current" | "unavailable";
  maxDays?: number;
  dateField: string;
  dimensions: ("location" | "provider")[];
  meaning: string;
  includes: string;
  excludes: string;
  interpretation: string;
  sourcePath: string;
};
export const metricDefinitions: MetricDefinition[] = [
  {
    id: "appointments.starts",
    version: 1,
    label: "Appointments starting in period",
    domain: "Schedule",
    unit: "appointments",
    permission: "readSchedule",
    state: "available",
    phase: "10A",
    basis: "instant",
    dateField: "Appointment start time",
    dimensions: ["location", "provider"],
    meaning:
      "Count of distinct appointment records whose start falls within the selected clinic dates.",
    includes:
      "Every current appointment status, including cancelled and no-show records; each appointment counts once.",
    excludes:
      "Deleted/nonexistent records and appointments starting outside the interval. Rescheduled records use their current start.",
    interpretation:
      "A schedule record count, not completed visits, utilization or bookings created during the period. Current status is captured at generation time.",
    sourcePath: "/schedule",
  },
  {
    id: "tasks.operations.active_due",
    version: 1,
    label: "Active operational tasks due in period",
    domain: "Work queues",
    unit: "tasks",
    permission: "patients",
    state: "available",
    phase: "10A",
    basis: "date",
    dateField: "Task due date",
    dimensions: [],
    meaning:
      "Count of current open or in-progress operational tasks with a due date in the selected inclusive clinic-date range.",
    includes: "OPERATIONS visibility and OPEN or IN_PROGRESS status, assigned or unassigned.",
    excludes:
      "Clinical, completed and cancelled tasks; tasks due outside the interval. Provider and location filters are unsupported.",
    interpretation:
      "Current workload by due date, not historical backlog or a count of tasks created/completed during the interval.",
    sourcePath: "/work?scope=TEAM",
  },
  {
    id: "encounters.unsigned_created",
    version: 1,
    label: "Unsigned encounters created in period",
    domain: "Clinical",
    unit: "encounters",
    permission: "readChart",
    state: "available",
    phase: "10A",
    basis: "instant",
    dateField: "Encounter creation time",
    dimensions: ["location", "provider"],
    meaning:
      "Count of currently draft, unsigned encounters created within the selected clinic dates.",
    includes:
      "DRAFT encounters with no signedAt; the encounter provider defines provider scope. Linked appointments define location scope.",
    excludes:
      "Signed encounters and encounters created outside the period. A location filter excludes encounters without a linked appointment.",
    interpretation:
      "Current unsigned workload from a creation cohort, not the number unsigned at an earlier cutoff. Appointment date and encounter creation date can differ.",
    sourcePath: "/work?scope=TEAM",
  },
  {
    id: "inventory.movements_recorded",
    version: 1,
    label: "Stock movements recorded in period",
    domain: "Inventory",
    unit: "ledger entries",
    permission: "inventoryRead",
    state: "available",
    phase: "10A",
    basis: "instant",
    dateField: "Movement recording time",
    dimensions: ["location"],
    meaning: "Count of physical stock ledger entries recorded within the selected clinic dates.",
    includes:
      "Openings, receipts, counts (including zero differences), adjustments, damage, returns, transfers and reversals. Each transfer leg counts separately.",
    excludes:
      "Lot-attribution-only records, purchase-order drafts and entries recorded outside the interval. Provider scope is unsupported.",
    interpretation:
      "An activity count, not quantities received, inventory value or an effective-date closing balance. Stock units are never summed together.",
    sourcePath: "/inventory/reporting",
  },
  ...financialDefinitions,
  ...operationsDefinitions,
  {
    id: "workforce.approved_hours",
    version: 1,
    label: "Approved hours and attendance",
    domain: "Workforce",
    unit: "hours",
    permission: "settings",
    state: "planned",
    phase: "8.2 / 10C",
    basis: "unavailable",
    dateField: "Use the specialized approved-time report",
    dimensions: [],
    meaning:
      "This general reporting metric is not connected to approved timekeeping. Use Time reports & exports for implemented approval and hour-category evidence.",
    includes:
      "The specialized time report checks employee and manager access independently of clinical access.",
    excludes: "Scheduled coverage is not attendance, payroll or approved worked hours.",
    interpretation: "Unavailable values are not zero.",
    sourcePath: "/timekeeping/reports",
  },
  {
    id: "quality.follow_through",
    version: 1,
    label: "Recall and result follow-through",
    domain: "Clinical",
    unit: "cases",
    permission: "readChart",
    state: "planned",
    phase: "10D",
    basis: "unavailable",
    dateField: "Awaiting source workflows",
    dimensions: [],
    meaning:
      "Follow-through measures will be added when the corresponding clinical workflows exist.",
    includes: "Future source-backed recall, result-review and referral measures.",
    excludes: "No estimated completion rates or fabricated denominators.",
    interpretation: "Unavailable values are not zero.",
    sourcePath: "/work?scope=TEAM",
  },
];

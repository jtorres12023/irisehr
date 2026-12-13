import { createHash } from "node:crypto";
import { zipSync, strToU8 } from "fflate";
import type { TimeReport } from "./export-source";
export const checksum = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
type Cell = string | number | null;
function cell(v: Cell) {
  const s = v === null ? "" : String(v),
    safe = typeof v === "string" && /^[\s]*[=+\-@\t\r]/.test(s) ? "'" + s : s;
  return '"' + safe.replaceAll('"', '""') + '"';
}
const csv = (headers: string[], rows: Cell[][]) =>
  [headers, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
const hours = (ms: number | null) => (ms === null ? null : (ms / 3600000).toFixed(8));
export type ExportMeta = {
  id: string;
  groupId: string;
  version: number;
  supersedesId: string | null;
  createdAt: string;
  actorId: string;
  actorName: string;
  reason: string;
};
export function timeExportFiles(report: TimeReport, meta: ExportMeta) {
  const header = [
    "export_id",
    "export_group_id",
    "export_version",
    "supersedes_export_id",
    "from",
    "through",
    "timezone",
    "practice_id",
    "data_mode",
    "source_fingerprint",
  ];
  const base: Cell[] = [
    meta.id,
    meta.groupId,
    meta.version,
    meta.supersedesId,
    report.window.from,
    report.window.through,
    report.window.timezone,
    report.practiceId,
    report.mode,
    report.fingerprint,
  ];
  const file = (h: string[], r: Cell[][]) =>
    csv(
      [...header, ...h],
      r.map((v) => [...base, ...v]),
    );
  const comparison: Cell[][] = [];
  for (const e of report.employees) {
    const row = (
      id: string,
      name: string,
      scheduled: number | null,
      recorded: number | null,
      effective: number | null,
      approved: number,
      breaks: number,
      t: typeof e.categories,
    ) =>
      [
        e.userId,
        e.employeeName,
        id,
        name,
        scheduled,
        hours(scheduled),
        recorded,
        hours(recorded),
        effective,
        hours(effective),
        approved,
        hours(approved),
        breaks,
        t.regularMs,
        t.overtimeMs,
        t.paidBreakMs,
        t.holidayMs,
        t.sickMs,
        t.ptoMs,
        t.unpaidMs,
        t.premiumMs,
        t.holidayWorkedMs,
        t.paidCategoryMs,
        e.scheduleStatus,
      ] as Cell[];
    comparison.push(
      row(
        "",
        "ALL_CLINICS",
        e.scheduledMs,
        e.recordedWorkMs,
        e.effectiveWorkMs,
        e.approvedWorkMs,
        e.approvedBreakMs,
        e.categories,
      ),
    );
    for (const l of e.locations)
      comparison.push(
        row(
          l.locationId,
          l.locationName,
          e.scheduledMs === null ? null : l.scheduledObservedMs,
          l.recordedWorkMs,
          l.effectiveWorkMs,
          l.approvedWorkMs,
          l.approvedBreakMs,
          l.categories,
        ),
      );
  }
  const files: Record<string, string> = {
    "categories.csv": file(
      [
        "employee_id",
        "employee_name",
        "location_id",
        "location_name",
        "category",
        "payroll_code",
        "treatment",
        "component",
        "duration_ms",
        "hours_display",
        "timesheet_id",
        "timesheet_version",
        "approval_event_id",
        "timesheet_fingerprint",
        "source_key",
        "pay_entry_id",
        "category_version",
        "policy_id",
        "policy_version",
        "starts_at_utc",
        "ends_at_utc",
      ],
      report.categoryRows.map((r) => [
        r.userId,
        r.employeeName,
        r.locationId,
        r.locationName,
        r.category,
        r.payrollCode,
        r.treatment,
        r.component,
        r.durationMs,
        hours(r.durationMs),
        r.sheetId,
        r.sheetVersion,
        r.approvalEventId,
        r.sheetFingerprint,
        r.sourceKey,
        r.entryId,
        r.categoryVersion,
        r.policyId,
        r.policyVersion,
        r.startsAt,
        r.endsAt,
      ]),
    ),
    "comparison.csv": file(
      [
        "employee_id",
        "employee_name",
        "location_id",
        "location_name",
        "scheduled_observed_ms",
        "scheduled_hours_display",
        "recorded_original_work_ms",
        "recorded_hours_display",
        "effective_work_ms",
        "effective_hours_display",
        "approved_work_ms",
        "approved_hours_display",
        "approved_break_ms",
        "regular_ms",
        "overtime_ms",
        "included_paid_break_ms",
        "holiday_off_ms",
        "sick_ms",
        "pto_ms",
        "unpaid_leave_ms",
        "holiday_premium_designation_ms",
        "holiday_worked_information_ms",
        "paid_category_ms",
        "schedule_evidence_status",
      ],
      comparison,
    ),
    "evidence.json":
      JSON.stringify(
        {
          schemaVersion: 1,
          metadata: meta,
          report,
          notes: {
            identity:
              "Internal employee and clinic IDs; provider-neutral format, not a payroll-provider upload contract.",
            precision:
              "duration_ms is authoritative; hours_display is rounded presentation only. No punch rounding or monetary calculations.",
            categories:
              "REGULAR and OVERTIME include policy-paid breaks. Holiday work is informational and premium designations do not add paid hours. Paid-category totals exclude unpaid leave and premium/informational rows.",
            schedule:
              "Recorded published/ad-hoc coverage assignments only; missing schedule evidence is unavailable, not zero. Draft rosters do not count.",
            payment: "No wages paid or payroll-provider transmission is represented.",
          },
        },
        null,
        2,
      ) + "\n",
  };
  files["manifest.json"] =
    JSON.stringify(
      {
        schemaVersion: 1,
        formatVersion: 1,
        ...meta,
        practiceId: report.practiceId,
        sourceFingerprint: report.fingerprint,
        employeeIds: report.employeeIds,
        window: report.window,
        files: Object.entries(files).map(([name, content]) => ({
          name,
          sha256: checksum(content),
          bytes: Buffer.byteLength(content, "utf8"),
        })),
      },
      null,
      2,
    ) + "\n";
  if (Object.values(files).reduce((n, s) => n + Buffer.byteLength(s, "utf8"), 0) > 25 * 1024 * 1024)
    throw new Error("Frozen artifacts exceed the 25 MiB limit; reduce the selection.");
  return files;
}
export function exportFileBytes(files: Record<string, string>, kind: string) {
  const names: Record<string, string> = {
    categories: "categories.csv",
    comparison: "comparison.csv",
    evidence: "evidence.json",
    manifest: "manifest.json",
  };
  if (kind === "bundle")
    return {
      bytes: zipSync(
        Object.fromEntries(
          Object.entries(files)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([name, content]) => [name, strToU8(content)]),
        ),
        { level: 6, mtime: new Date(2000, 0, 1) },
      ),
      type: "application/zip",
      extension: "zip",
    };
  const name = names[kind];
  if (!name || typeof files[name] !== "string")
    throw new Error("Choose an available frozen timekeeping artifact.");
  return {
    bytes: strToU8(files[name]),
    type: name.endsWith("csv") ? "text/csv; charset=utf-8" : "application/json; charset=utf-8",
    extension: name.endsWith("csv") ? "csv" : "json",
  };
}

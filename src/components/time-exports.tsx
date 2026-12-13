"use client";
import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { TimeExportWorkspace as W } from "@/lib/time-clock/export-service";
import type { TimeReportView as Report } from "@/lib/time-clock/export-source";
import { timeReportPreviewAction, timeExportCaptureAction } from "@/app/time-export-actions";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
const hours = (ms: number | null) =>
  ms === null ? "Unavailable" : `${(ms / 3600000).toFixed(2)} h`;
function ReportSummary({ p, frozen = false }: { p: Report; frozen?: boolean }) {
  return (
    <div className="billing-stack">
      <h3>
        {frozen ? "Frozen comparison & category totals" : "Current comparison & export controls"}
      </h3>
      <p>
        <strong>
          {p.ready ? "All selected employees reconcile" : "Review exceptions before export"}
        </strong>{" "}
        · {p.window.from} through {p.window.through} · {p.window.timezone}.
      </p>
      {!!p.blockers.length && (
        <section className="notice" aria-label="Export blockers">
          <h4>{p.blockers.length} export exception(s)</h4>
          <ul>
            {p.blockers.map((b, i) => (
              <li key={i}>
                {p.employees.find((e) => e.userId === b.userId)?.employeeName || "Batch"}:{" "}
                {b.message} <span className="muted">({b.code})</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {p.warnings.map((x, i) => (
        <p className="notice" key={i}>
          {x}
        </p>
      ))}
      <p>
        Schedule shows recorded coverage assignments, including published rosters. Draft rosters do
        not count. Missing schedule is unavailable; original incomplete punches remain unresolved
        even when a correction supplies approved effective time.
      </p>
      <div className="table-scroll">
        <table>
          <caption>Scheduled, original recorded, effective and approved time</caption>
          <thead>
            <tr>
              <th>Employee</th>
              <th>Scheduled observed</th>
              <th>Original worked</th>
              <th>Effective worked</th>
              <th>Approved worked</th>
              <th>Regular</th>
              <th>Overtime</th>
              <th>Paid time off</th>
            </tr>
          </thead>
          <tbody>
            {p.employees.map((e) => (
              <tr key={e.userId}>
                <th>
                  {e.employeeName}
                  {!e.active && " · inactive"}
                </th>
                <td>{hours(e.scheduledMs)}</td>
                <td>{hours(e.recordedWorkMs)}</td>
                <td>{hours(e.effectiveWorkMs)}</td>
                <td>{hours(e.approvedWorkMs)}</td>
                <td>{e.classified ? hours(e.categories.regularMs) : "Unclassified"}</td>
                <td>{e.classified ? hours(e.categories.overtimeMs) : "Unclassified"}</td>
                <td>{e.classified ? hours(e.categories.paidNonWorkedMs) : "Unclassified"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {p.employees.map((e) => (
        <details key={e.userId}>
          <summary>{e.employeeName} · clinic and category details</summary>
          {e.classified ? (
            <>
              <p>
                Approved breaks {hours(e.approvedBreakMs)} · policy-paid breaks included in
                regular/overtime {hours(e.categories.paidBreakMs)} · paid categories{" "}
                {hours(e.categories.paidCategoryMs)}.
              </p>
              <p>
                Holiday off {hours(e.categories.holidayMs)} · sick {hours(e.categories.sickMs)} ·
                PTO {hours(e.categories.ptoMs)} · unpaid leave {hours(e.categories.unpaidMs)} ·
                holiday work (information) {hours(e.categories.holidayWorkedMs)} · premium
                designation {hours(e.categories.premiumMs)}.
              </p>
            </>
          ) : (
            <p>
              Category totals remain unclassified until complete policy approval. No zero payroll
              total is assumed.
            </p>
          )}
          <p>
            Effective minus recorded schedule:{" "}
            {hours(
              e.scheduledMs === null || e.effectiveWorkMs === null
                ? null
                : e.effectiveWorkMs - e.scheduledMs,
            )}{" "}
            · effective minus approved work:{" "}
            {hours(e.effectiveWorkMs === null ? null : e.effectiveWorkMs - e.approvedWorkMs)}.
            Schedule differences are informational.
          </p>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Clinic</th>
                  <th>Original worked</th>
                  <th>Effective worked</th>
                  <th>Approved worked</th>
                  <th>Regular</th>
                  <th>Overtime</th>
                  <th>Paid non-worked</th>
                </tr>
              </thead>
              <tbody>
                {e.locations.map((l) => (
                  <tr key={l.locationId}>
                    <th>{l.locationName}</th>
                    <td>{hours(l.recordedWorkMs)}</td>
                    <td>{hours(l.effectiveWorkMs)}</td>
                    <td>{hours(l.approvedWorkMs)}</td>
                    <td>{e.classified ? hours(l.categories.regularMs) : "Unclassified"}</td>
                    <td>{e.classified ? hours(l.categories.overtimeMs) : "Unclassified"}</td>
                    <td>{e.classified ? hours(l.categories.paidNonWorkedMs) : "Unclassified"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            {e.assignmentCount} assignment source(s) · {e.sourceCount} effective shift source(s).
          </p>
          <ul>
            {e.timesheets.map((s) => (
              <li key={s.id}>
                <Link
                  href={`/timekeeping?employee=${encodeURIComponent(e.userId)}&sheet=${encodeURIComponent(s.id)}`}
                >
                  {s.from}–{s.through} · {s.state} · v{s.version}
                </Link>
              </li>
            ))}
          </ul>
        </details>
      ))}
      <p>
        {p.approvedSheets.length} approval record(s) · {p.categoryRowCount} category allocation(s).
        Paid breaks are already included in regular/overtime. Premium designations, unpaid leave and
        holiday-work information do not add paid hours.
      </p>
    </div>
  );
}
export function TimeExports({ w, defaultEmployee }: { w: W; defaultEmployee: string }) {
  const router = useRouter(),
    [busy, start] = useTransition(),
    [error, setError] = useState(""),
    [dirty, setDirty] = useState(false),
    [preview, setPreview] = useState<Report | null>(null),
    retry = useRef<{ fingerprint: string; key: string } | null>(null);
  useUnsavedPatientChanges(dirty);
  const selected = w.selected,
    unchanged = !!preview?.latest && preview.latest.fingerprint === preview.fingerprint;
  return (
    <>
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      <section className="card padded billing-stack">
        <h2>Review an employee/date selection</h2>
        <p>
          Choose 1–31 clinic dates and up to 25 employees. Exports require whole, classified
          approved timesheets covering every selected date. Internal employee and clinic IDs are
          retained for a future payroll adapter.
        </p>
        <form
          className="billing-form"
          onChange={() => {
            setDirty(true);
            setPreview(null);
          }}
          onSubmit={(e) => {
            e.preventDefault();
            const d = new FormData(e.currentTarget);
            start(async () => {
              setError("");
              try {
                const r = await timeReportPreviewAction({
                  from: String(d.get("from")),
                  through: String(d.get("through")),
                  timezone: w.timezone,
                  employeeIds: d.getAll("employees").map(String),
                });
                if (!r.ok) {
                  setError(r.error);
                  return;
                }
                setPreview(r.report);
                setDirty(false);
              } catch {
                setError("Report could not be loaded. Your selection has been kept.");
              }
            });
          }}
        >
          <div className="form-grid">
            <label>
              Report from
              <input
                name="from"
                type="date"
                required
                defaultValue={selected?.from || w.defaultFrom}
                max={w.today}
              />
            </label>
            <label>
              Report through
              <input
                name="through"
                type="date"
                required
                defaultValue={selected?.through || w.defaultThrough}
                max={w.today}
              />
            </label>
          </div>
          <label>
            Employees for report
            <select
              name="employees"
              aria-label="Employees for report"
              multiple
              required
              size={Math.min(8, Math.max(3, w.employees.length))}
              defaultValue={selected?.employeeIds || (defaultEmployee ? [defaultEmployee] : [])}
            >
              {w.employees.map((e) => (
                <option key={e.id} value={e.userId!}>
                  {e.displayName}
                  {!e.active ? " · inactive" : ""}
                </option>
              ))}
            </select>
          </label>
          <button className="button primary" disabled={busy}>
            {busy ? "Loading…" : "Review current sources"}
          </button>
        </form>
      </section>
      {preview && (
        <section className="card padded billing-stack" aria-label="Live time report">
          <ReportSummary p={preview} />
          {preview.latest && (
            <p>
              Latest saved version:{" "}
              <Link href={`/timekeeping/reports?export=${preview.latest.id}`}>
                v{preview.latest.version}
              </Link>
              . A new version preserves its original employee/date selection.
            </p>
          )}
          {unchanged ? (
            <p className="notice">
              This evidence already has a saved export. Download that version again.
            </p>
          ) : (
            preview.ready && (
              <form
                className="billing-form"
                onChange={() => setDirty(true)}
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = e.currentTarget,
                    d = new FormData(f),
                    data = {
                      from: preview.window.from,
                      through: preview.window.through,
                      timezone: preview.window.timezone,
                      employeeIds: preview.employeeIds,
                      previewFingerprint: preview.previewFingerprint,
                      supersedesId: preview.latest?.id || "",
                      reason: String(d.get("reason")),
                      reviewed: d.get("reviewed") === "on",
                    },
                    fingerprint = JSON.stringify(data);
                  if (retry.current?.fingerprint !== fingerprint)
                    retry.current = { fingerprint, key: crypto.randomUUID() };
                  const operationKey = retry.current.key;
                  start(async () => {
                    setError("");
                    try {
                      const r = await timeExportCaptureAction({ ...data, operationKey });
                      if (!r.ok) {
                        setError(r.error);
                        return;
                      }
                      retry.current = null;
                      setDirty(false);
                      router.push(`/timekeeping/reports?export=${r.id}`);
                      router.refresh();
                    } catch {
                      setError(
                        "Connection lost. Retry unchanged details or refresh to check the saved export.",
                      );
                    }
                  });
                }}
              >
                <label>
                  Export review reason
                  <input name="reason" required minLength={3} maxLength={1000} />
                </label>
                <label className="billing-check">
                  <input name="reviewed" type="checkbox" required />I reviewed all employees, clinic
                  totals and approval evidence; this records hours, not payroll payment
                </label>
                <button className="button primary" disabled={busy}>
                  {preview.latest ? "Capture revised export" : "Capture reviewed export"}
                </button>
              </form>
            )
          )}
        </section>
      )}
      {selected && (
        <section className="card padded billing-stack" id="saved-time-export">
          <h2>Saved time export · v{selected.version}</h2>
          <p>
            {selected.actorName} · {selected.createdAt} · {selected.reason}
          </p>
          {selected.needsRevision && (
            <p className="notice">
              An included timesheet has been reopened or reapproved. This saved version remains
              frozen; review current sources to capture a revision after approval.
            </p>
          )}
          {selected.latest?.id !== selected.id && (
            <p className="notice">
              A newer version exists.{" "}
              <Link href={`/timekeeping/reports?export=${selected.latest?.id}`}>
                Open v{selected.latest?.version}
              </Link>
              . Downloading this version retains its original bytes.
            </p>
          )}
          {selected.supersedesId && (
            <p>
              Revises{" "}
              <Link href={`/timekeeping/reports?export=${selected.supersedesId}`}>
                the prior frozen export
              </Link>
              .
            </p>
          )}
          <p className="muted">
            Export ID {selected.id} · source fingerprint {selected.fingerprint}
          </p>
          <div className="billing-actions">
            {[
              ["bundle", "Download evidence bundle"],
              ["categories", "Category CSV"],
              ["comparison", "Comparison CSV"],
              ["evidence", "Source evidence JSON"],
              ["manifest", "Checksums & manifest"],
            ].map(([kind, label]) => (
              <a
                key={kind}
                className="button secondary"
                href={`/api/timekeeping/exports/${selected.id}?kind=${kind}`}
              >
                {label}
              </a>
            ))}
          </div>
          <p>
            Synthetic hour export · provider-neutral format v1. Exact milliseconds are
            authoritative; decimal-hour fields are display values. No wage rates, payments or
            provider transmission are recorded.
          </p>
          <details>
            <summary>Frozen report & reconciliation</summary>
            <ReportSummary p={selected.report} frozen />
          </details>
        </section>
      )}
      <section className="card padded billing-stack">
        <h2>Saved export history</h2>
        {!w.exports.length && <p>No time exports captured.</p>}
        <ul>
          {w.exports.map((e) => (
            <li key={e.id}>
              <Link href={`/timekeeping/reports?export=${e.id}`}>
                {e.from}–{e.through} · v{e.version} · {e.employeeIds.length} employee(s) ·{" "}
                {e.createdAt}
              </Link>
            </li>
          ))}
        </ul>
        <nav className="billing-actions" aria-label="Export history pages">
          <span>
            Page {w.page} · {w.count} saved version(s)
          </span>
          {w.page > 1 && <Link href={`/timekeeping/reports?page=${w.page - 1}`}>Previous</Link>}
          {w.page * 20 < w.count && (
            <Link href={`/timekeeping/reports?page=${w.page + 1}`}>Next</Link>
          )}
        </nav>
      </section>
    </>
  );
}

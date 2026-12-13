import type { OvertimeEvidence } from "@/lib/time-clock/overtime-source";
const hours = (n: number | null) => (n == null ? "Unclassified" : `${(n / 3600000).toFixed(2)} h`);
export function OvertimeSummary({ evidence: e }: { evidence?: OvertimeEvidence }) {
  if (!e)
    return (
      <p>
        This saved version predates weekly pay-hour classification; its original evidence remains
        frozen.
      </p>
    );
  return (
    <section className="billing-stack" aria-label="Weekly pay-hour classification">
      <h3>Weekly pay-hour classification</h3>
      <p>
        <strong>
          {e.payrollReady
            ? "Complete source classification"
            : "Provisional · not ready for categorized export"}
        </strong>{" "}
        · synthetic fixed-week 40-hour rule. Wages and payroll payment are separate.
      </p>
      <div className="report-metric-grid">
        <article className="report-metric">
          <h4>Regular hours in selected period</h4>
          <p>{hours(e.regularMs)}</p>
        </article>
        <article className="report-metric">
          <h4>Overtime hours in selected period</h4>
          <p>{hours(e.overtimeMs)}</p>
        </article>
        <article className="report-metric">
          <h4>Included paid breaks</h4>
          <p>{hours(e.paidBreakMs)}</p>
        </article>
      </div>
      <p>
        Actual work and reviewed paid breaks count under the assigned rule. Holiday, sick, PTO,
        unpaid leave and holiday-premium designations do not increase its overtime counter.
      </p>
      {e.warnings.map((x) => (
        <p className="notice" key={x}>
          {x}
        </p>
      ))}
      {!!e.issues.length && (
        <ul>
          {e.issues.map((x) => (
            <li key={x.code + x.sourceKey}>{x.message}</li>
          ))}
        </ul>
      )}
      {e.weeks.map((w) => (
        <details key={w.startsAt}>
          <summary>
            Workweek {w.startsAt} · {(w.eligibleMs / 3600000).toFixed(2)} eligible hours · policy v
            {w.policy.version}
          </summary>
          <p>
            {w.startsAt} to {w.endsAt} (end exclusive, fixed 168 hours). Display timezone:{" "}
            {w.policy.timezone}; local boundary hours may shift with DST.
          </p>
          <p>
            {w.policy.employerName} · {w.policy.eligibility} · recorded breaks:{" "}
            {w.policy.breakTreatment} · {w.policy.locationIds.length} clinic locations ·{" "}
            {w.elapsed ? "Elapsed workweek" : "In progress"}.
          </p>
          <p>
            Whole week: worked {hours(w.workMs)}, breaks {hours(w.breakMs)}, regular{" "}
            {hours(w.regularMs)}, overtime {hours(w.overtimeMs)}. Selected-period totals above use
            only the intersecting portions.
          </p>
          <p>
            Reviewed by {w.policy.actorName} · {w.policy.createdAt} · {w.policy.reason}
          </p>
          <details>
            <summary>Source allocation · {w.pieces.length} segments</summary>
            <ul>
              {w.pieces.map((p, i) => (
                <li key={i}>
                  {p.startsAt} to {p.endsAt} · {p.kind} · {p.sourceKey} · location {p.locationId} ·
                  regular {hours(p.regularMs)} · overtime {hours(p.overtimeMs)}
                </li>
              ))}
            </ul>
          </details>
        </details>
      ))}
    </section>
  );
}

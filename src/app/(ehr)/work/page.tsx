import Link from "next/link";
import { can } from "@/lib/auth";
import { date } from "@/lib/format";
import { context } from "@/lib/auth";
import { workWorkspace } from "@/lib/work/service";
import { PageHeading, Badge } from "@/components/ui";
import { WorkTaskEditor } from "@/components/work-task-editor";
import { templates } from "@/lib/clinical";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string>>;
}) {
  const ctx = await context(),
    w = await workWorkspace(ctx, await searchParams),
    f = w.filters;
  const url = (patch: Record<string, string>) =>
    `/work?${new URLSearchParams({ ...Object.fromEntries(Object.entries(f).map(([k, v]) => [k, String(v)])), ...patch })}`;
  const pages = (kind: "taskPage" | "chartPage" | "closurePage", count: number) => (
    <nav
      className="billing-actions"
      aria-label={
        kind === "taskPage"
          ? "Task pages"
          : kind === "chartPage"
            ? "Unsigned chart pages"
            : "Checkout pages"
      }
    >
      <span>
        Page {f[kind]} · {count} records
      </span>
      {f[kind] > 1 && (
        <Link className="button secondary small" href={url({ [kind]: String(f[kind] - 1) })}>
          Previous
        </Link>
      )}
      {f[kind] * w.pageSize < count && (
        <Link className="button secondary small" href={url({ [kind]: String(f[kind] + 1) })}>
          Next
        </Link>
      )}
    </nav>
  );
  return (
    <div className="billing-stack work-workspace">
      <PageHeading
        title="Work queues"
        description="Assigned work and unsigned charts. All due dates use the practice timezone."
        action={
          <div className="billing-actions">
            {can(ctx, "readSchedule") && (
              <Link href="/recalls" className="button secondary">
                Recalls &amp; waitlist
              </Link>
            )}
            {can(ctx, "clinicalMessaging") && (
              <Link href="/clinical-messages" className="button secondary">
                Clinical messages
              </Link>
            )}
            <Link href="/intake" className="button secondary">
              Patient intake
            </Link>
            {can(ctx, "readChart") && (
              <Link className="button secondary" href="/orders">
                Results & follow-through
              </Link>
            )}
            <Link className="button secondary" href="/prescriptions/releases">
              Prescription releases
            </Link>
            <Link href="/staff/coverage#open-work" className="button secondary">
              Reassign open work
            </Link>
            <Link href="/" className="button secondary">
              Today’s visits
            </Link>
          </div>
        }
      />
      <nav className="work-scopes" aria-label="Work ownership">
        {[
          ["MINE", "My work"],
          ["TEAM", "Team work"],
          ["UNASSIGNED", "Unassigned"],
        ].map(([scope, label]) => (
          <Link
            key={scope}
            href={url({ scope, taskPage: "1", chartPage: "1" })}
            aria-current={f.scope === scope ? "page" : undefined}
          >
            {label}
          </Link>
        ))}
      </nav>
      <form className="card padded work-filters">
        <input type="hidden" name="scope" value={f.scope} />
        {f.patient && <input type="hidden" name="patient" value={f.patient} />}
        {!w.selected && (
          <>
            <label>
              Patient name or MRN
              <input name="q" defaultValue={f.q} maxLength={100} />
            </label>
          </>
        )}
        <label>
          Task status
          <select name="state" aria-label="Task status" defaultValue={f.state}>
            <option value="ACTIVE">Open and in progress</option>
            <option value="COMPLETED">Completed</option>
            <option value="CANCELLED">Cancelled</option>
            <option value="ALL">All statuses</option>
          </select>
        </label>
        <label className="billing-check">
          <input type="checkbox" name="overdue" value="yes" defaultChecked={Boolean(f.overdue)} />
          Overdue tasks only
        </label>
        <button className="button secondary">Apply filters</button>
        <Link href={`/work?scope=${f.scope}`}>Clear filters</Link>
      </form>
      {w.selected && (
        <p className="notice">
          Patient: {w.selected.firstName} {w.selected.lastName} · {w.selected.mrn}.{" "}
          <Link href="/work?scope=TEAM">Show all patients</Link>
        </p>
      )}
      <section className="card padded">
        <div className="billing-row">
          <h2>Tasks · {w.taskCount}</h2>
          <a href="#new-task">New task</a>
        </div>
        {!w.tasks.length && (
          <p>
            No tasks match these filters. Team work includes tasks assigned to others; Unassigned
            shows work awaiting an owner.
          </p>
        )}
        {w.tasks.map((t) => (
          <article className="work-row" key={t.id}>
            <div>
              <Link href={`/work/${t.id}`}>
                <strong>{t.title}</strong>
              </Link>
              <p>
                {t.patient.firstName} {t.patient.lastName} · {t.patient.mrn}
              </p>
              <small>
                {t.visibility.toLowerCase()} · {t.assigneeName || "Unassigned"}
                {t.assigneeId &&
                !w.staff.some(
                  (s) => s.id === t.assigneeId && (t.visibility !== "CLINICAL" || s.clinical),
                )
                  ? " · inactive; needs reassignment"
                  : ""}
              </small>
            </div>
            <div>
              <Badge status={t.status} />
              <p>
                <strong>{t.priority.toLowerCase()}</strong> · Due {t.dueOn}
                {t.dueOn < w.today && ["OPEN", "IN_PROGRESS"].includes(t.status)
                  ? " · Overdue"
                  : ""}
              </p>
            </div>
          </article>
        ))}
        {pages("taskPage", w.taskCount)}
      </section>
      {w.clinical && (
        <section className="card padded">
          <h2>Unsigned charts · {w.chartCount}</h2>
          <p className="muted">
            Existing draft encounters, oldest first. Task status and overdue filters do not change
            this list. Viewing this queue creates no tasks.
          </p>
          {!w.charts.length && (
            <p>No unsigned charts match this ownership and patient selection.</p>
          )}
          {w.charts.map((c) => (
            <article className="work-row" key={c.id}>
              <div>
                <Link href={`/encounters/${c.id}`}>
                  <strong>
                    {c.patient.firstName} {c.patient.lastName}
                  </strong>
                </Link>
                <p>
                  {c.patient.mrn} · {templates[c.template as keyof typeof templates] || c.template}
                </p>
                <p>
                  <Link href={`/encounters/${c.id}/readiness`}>{c.preparation.label}</Link>
                </p>
                <small>
                  {c.providerName} · Started {date(c.createdAt, ctx.timezone)} · Updated{" "}
                  {date(c.updatedAt, ctx.timezone)}
                </small>
              </div>
              <Link
                className="button secondary small"
                href={url({ patient: c.patientId, encounter: c.id }) + "#new-task"}
              >
                Add follow-up task
              </Link>
            </article>
          ))}
          {pages("chartPage", w.chartCount)}
        </section>
      )}
      <section className="card padded">
        <h2>Checkout to review · {w.checkoutCount}</h2>
        <p className="muted">
          Operational checkout remains separate from signing. Team work includes other providers;
          completed checkout is available through visit details.
        </p>
        {!w.checkouts.length && (
          <p>No pending checkout matches this ownership and patient selection.</p>
        )}
        {w.checkouts.map((c) => (
          <article className="work-row" key={c.id}>
            <div>
              <strong>
                {c.patient.firstName} {c.patient.lastName}
              </strong>
              <p>
                {c.patient.mrn} · Visit {date(c.createdAt, ctx.timezone)}
                {c.closure?.state === "CLOSED"
                  ? " · Checkout completed; outstanding work remains"
                  : ""}
              </p>
            </div>
            <Link className="button secondary small" href={`/encounters/${c.id}/closure`}>
              Review visit checkout
            </Link>
          </article>
        ))}
        {pages("closurePage", w.checkoutCount)}
      </section>
      <section id="new-task" className="card padded">
        <h2>New patient task</h2>
        {w.selected ? (
          <>
            <p>
              {w.selected.firstName} {w.selected.lastName} · {w.selected.mrn}
            </p>
            <WorkTaskEditor
              key={w.selected.id + f.encounter}
              patientId={w.selected.id}
              staff={w.staff}
              clinical={w.clinical}
              today={w.today}
              encounters={w.encounters}
              encounterId={f.encounter}
            />
          </>
        ) : (
          <>
            <p>
              Search for a patient above, then select the intended record. Results are limited to
              20; use the MRN to narrow a search.
            </p>
            {w.matches.map((p) => (
              <p key={p.id}>
                <Link href={url({ patient: p.id, taskPage: "1", chartPage: "1" }) + "#new-task"}>
                  {p.firstName} {p.lastName} · {p.mrn}
                </Link>
              </p>
            ))}
          </>
        )}
      </section>
    </div>
  );
}

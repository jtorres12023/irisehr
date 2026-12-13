import Link from "next/link";
import { notFound } from "next/navigation";
import { context, can } from "@/lib/auth";
import { todayKey } from "@/lib/format";
import { workTaskDetail } from "@/lib/work/service";
import { WorkTaskEditor } from "@/components/work-task-editor";
import { PageHeading, Badge } from "@/components/ui";
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string; saved?: string }>;
}) {
  const ctx = await context(),
    { id } = await params,
    q = await searchParams,
    page = Math.min(100000, Math.max(1, Number(q.page) || 1));
  const w = await workTaskDetail(ctx, id, Math.floor(page)).catch((e) => {
    if (e.message === "Task not found.") notFound();
    throw e;
  });
  return (
    <div className="billing-stack work-workspace">
      <PageHeading
        title={w.task.title}
        description={`${w.patient.firstName} ${w.patient.lastName} · ${w.patient.mrn}`}
        action={
          <Link className="button secondary" href={`/work?scope=TEAM&patient=${w.patient.id}`}>
            Patient work queue
          </Link>
        }
      />
      {q.saved === "yes" && (
        <p className="notice" role="status">
          Task saved. Review the current version and history below.
        </p>
      )}
      <section className="card padded">
        <div className="billing-actions">
          <Badge status={w.task.status} />
          <span>
            {w.task.visibility.toLowerCase()} · Version {w.task.version} · Updated{" "}
            {new Date(w.task.updatedAt).toLocaleString("en-US", { timeZone: ctx.timezone })} by{" "}
            {w.task.actorName}
          </span>
          <Link href={`/patients/${w.patient.id}`}>Patient record</Link>
          {w.task.encounterId && (
            <Link href={`/encounters/${w.task.encounterId}`}>Linked encounter</Link>
          )}
        </div>
        <WorkTaskEditor
          key={w.task.version}
          patientId={w.patient.id}
          staff={w.staff}
          task={w.task}
          clinical={can(ctx, "chart")}
          today={todayKey(ctx.timezone)}
        />
      </section>
      <section className="card padded">
        <h2>Task history · {w.eventCount}</h2>
        {w.events.map((e) => (
          <details className="work-history" key={e.id}>
            <summary>
              {e.kind.toLowerCase().replaceAll("_", " ")} · {e.actorName} ·{" "}
              {new Date(e.createdAt).toLocaleString("en-US", { timeZone: ctx.timezone })}
            </summary>
            <p className="preserve">{e.reason}</p>
            <TaskChanges snapshot={e.snapshot} />
          </details>
        ))}
        <nav className="billing-actions" aria-label="Task history pages">
          {page > 1 && <Link href={`/work/${id}?page=${page - 1}`}>Previous history</Link>}
          {page * 20 < w.eventCount && (
            <Link href={`/work/${id}?page=${page + 1}`}>Next history</Link>
          )}
        </nav>
      </section>
    </div>
  );
}

function TaskChanges({ snapshot }: { snapshot: unknown }) {
  const s = snapshot as { before: Record<string, unknown> | null; after: Record<string, unknown> };
  const labels: Record<string, string> = {
    title: "Title",
    note: "Notes",
    assigneeName: "Assignee",
    dueOn: "Due date",
    priority: "Priority",
    status: "Status",
  };
  return (
    <dl className="work-changes">
      {Object.entries(labels)
        .filter(([key]) => !s.before || s.before[key] !== s.after[key])
        .map(([key, label]) => (
          <div key={key}>
            <dt>{label}</dt>
            <dd className="preserve">
              {s.before ? `${String(s.before[key] || "Not recorded")} → ` : ""}
              {String(s.after[key] || "Not recorded")}
            </dd>
          </div>
        ))}
    </dl>
  );
}

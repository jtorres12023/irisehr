import Link from "next/link";
import { notFound } from "next/navigation";
import { context } from "@/lib/auth";
import { closureWorkspace } from "@/lib/visits/service";
import { VisitClosure } from "@/components/visit-closure";
import { closureLabels, type ClosureItems } from "@/lib/visits/contract";
import { PageHeading } from "@/components/ui";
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
    page = Math.min(100000, Math.max(1, Math.floor(Number(q.page) || 1)));
  const w = await closureWorkspace(ctx, id, page).catch((e) => {
    if (e.message === "Encounter not found.") notFound();
    throw e;
  });
  return (
    <div className="billing-stack readiness-workspace">
      <PageHeading
        title="Visit checkout"
        description={`${w.patient.firstName} ${w.patient.lastName} · ${w.patient.mrn}`}
        action={
          <div className="billing-actions">
            <Link href={`/work?scope=TEAM&patient=${w.patient.id}`} className="button secondary">
              Patient work queue
            </Link>
            {w.clinical && (
              <Link href={`/encounters/${id}`} className="button secondary">
                Exam
              </Link>
            )}
          </div>
        }
      />
      {q.saved === "yes" && (
        <p role="status" className="notice">
          Visit checkout saved.
        </p>
      )}
      <p className="notice">
        {w.row?.state === "CLOSED" ? "Checkout completed" : "Checkout pending"}. Chart signing and
        task completion are separate. Reopening checkout does not change recorded departure.
      </p>
      <VisitClosure key={`${w.row?.version || 0}:${w.sourceFingerprint}`} initial={w} />
      <section className="card padded">
        <h2>Checkout history · {w.eventCount}</h2>
        {!w.eventCount && <p>No checkout recorded yet.</p>}
        {w.events.map((e) => {
          const s = e.snapshot as {
            after: { items: ClosureItems };
            summary: {
              unsignedChart: boolean;
              openClinicalTasks: number;
              openOperationalTasks: number;
              unreleasedPrescriptions: number;
            };
            unresolvedAcknowledged: boolean;
          };
          return (
            <details className="work-history" key={e.id}>
              <summary>
                {
                  (
                    {
                      SAVE: "Progress saved",
                      CLOSE: "Checkout completed",
                      REOPEN: "Checkout reopened",
                    } as Record<string, string>
                  )[e.kind]
                }{" "}
                · {e.actorName} ·{" "}
                {new Date(e.createdAt).toLocaleString("en-US", { timeZone: w.timezone })}
              </summary>
              <p className="preserve">{e.reason}</p>
              <p>
                Documentation outstanding: {s.summary.unsignedChart ? "Yes" : "No"} · Open clinical
                / operational tasks: {s.summary.openClinicalTasks} /{" "}
                {s.summary.openOperationalTasks} · Unreleased prescriptions:{" "}
                {s.summary.unreleasedPrescriptions} · Unfinished work acknowledged:{" "}
                {s.unresolvedAcknowledged ? "Yes" : "No"}
              </p>
              <ul>
                {Object.entries(s.after.items).map(([k, v]) => (
                  <li key={k}>
                    {closureLabels[k as keyof ClosureItems]} · {v.status.toLowerCase()}
                    {v.note ? ` · ${v.note}` : ""}
                  </li>
                ))}
              </ul>
            </details>
          );
        })}
        <nav className="billing-actions" aria-label="Checkout history pages">
          {page > 1 && (
            <Link href={`/encounters/${id}/closure?page=${page - 1}`}>Previous history</Link>
          )}
          {page * 20 < w.eventCount && (
            <Link href={`/encounters/${id}/closure?page=${page + 1}`}>Next history</Link>
          )}
        </nav>
      </section>
    </div>
  );
}

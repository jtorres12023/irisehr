import Link from "next/link";
import { notFound } from "next/navigation";
import { context, can } from "@/lib/auth";
import { readinessWorkspace } from "@/lib/readiness/service";
import { checklistLabels, type Checklist } from "@/lib/readiness/contract";
import { VisitReadiness } from "@/components/visit-readiness";
import { PageHeading, NoAccess } from "@/components/ui";
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string; saved?: string }>;
}) {
  const ctx = await context();
  if (!can(ctx, "readChart")) return <NoAccess />;
  const { id } = await params,
    q = await searchParams,
    page = Math.min(100000, Math.max(1, Math.floor(Number(q.page) || 1)));
  const w = await readinessWorkspace(ctx, id, page).catch((e) => {
    if (e.message === "Encounter not found.") notFound();
    throw e;
  });
  const state =
    w.encounter.status === "SIGNED"
      ? "Chart signed"
      : !w.row
        ? "Preparation not started"
        : w.row.state === "READY"
          ? w.sourceChanged ||
            !w.providerAvailable ||
            ["CANCELLED", "NO_SHOW"].includes(w.encounter.appointment?.status || "")
            ? "Needs recheck"
            : "Ready for provider"
          : w.row.state === "ACCEPTED"
            ? "Provider accepted"
            : "Preparing";
  return (
    <div className="billing-stack readiness-workspace">
      <PageHeading
        title="Visit readiness & handoff"
        description={`${w.encounter.patient.firstName} ${w.encounter.patient.lastName} · ${w.encounter.patient.mrn}`}
        action={
          <div className="billing-actions">
            <Link className="button secondary" href={`/encounters/${id}`}>
              Back to exam
            </Link>
            <Link
              className="button secondary"
              href={`/work?scope=TEAM&patient=${w.encounter.patientId}`}
            >
              Patient work queue
            </Link>
          </div>
        }
      />
      <p className="notice">
        <strong>{state}</strong> · Assigned provider: {w.providerName}. Preparation, provider
        acceptance and chart signing are separate actions.
      </p>
      {q.saved === "yes" && (
        <p role="status" className="notice">
          Preparation / handoff saved.
        </p>
      )}
      <VisitReadiness key={`${w.row?.version || 0}:${w.sourceFingerprint}`} initial={w} />
      <section className="card padded">
        <h2>Preparation history · {w.eventCount}</h2>
        {!w.events.length && <p>No preparation or handoff recorded yet.</p>}
        {w.events.map((e) => {
          const s = e.snapshot as {
            after: { items: Checklist };
            unresolved: string[];
            source: { encounterVersion: number; tasks: { id: string; title: string }[] };
            reviewed: boolean;
            unresolvedAcknowledged: boolean;
          };
          return (
            <details className="work-history" key={e.id}>
              <summary>
                {(
                  {
                    SAVE: "Preparation saved",
                    SEND: "Sent to provider",
                    ACCEPT: "Provider accepted",
                    WITHDRAW: "Handoff withdrawn",
                    RETURN: "Returned to preparation",
                  } as Record<string, string>
                )[e.kind] || e.kind}{" "}
                · {e.actorName} ·{" "}
                {new Date(e.createdAt).toLocaleString("en-US", { timeZone: ctx.timezone })}
              </summary>
              <p className="preserve">{e.reason}</p>
              <p>
                Saved chart version {s.source.encounterVersion} · Review confirmed:{" "}
                {s.reviewed ? "Yes" : "No"} · Unresolved work acknowledged:{" "}
                {s.unresolvedAcknowledged ? "Yes" : "No"}
              </p>
              <ul>
                {Object.entries(s.after.items).map(([key, v]) => (
                  <li key={key}>
                    {checklistLabels[key as keyof Checklist]} · {v.status.toLowerCase()}
                    {v.note ? ` · ${v.note}` : ""}
                  </li>
                ))}
              </ul>
              {s.source.tasks.map((t) => (
                <p key={t.id}>
                  Open task at this event: <Link href={`/work/${t.id}`}>{t.title}</Link>
                </p>
              ))}
            </details>
          );
        })}
        <nav className="billing-actions" aria-label="Preparation history pages">
          {page > 1 && (
            <Link href={`/encounters/${id}/readiness?page=${page - 1}`}>Previous history</Link>
          )}
          {page * 20 < w.eventCount && (
            <Link href={`/encounters/${id}/readiness?page=${page + 1}`}>Next history</Link>
          )}
        </nav>
      </section>
    </div>
  );
}

import { EventTimeEvidence } from "@/components/event-time-evidence";
import { eventStamp } from "@/lib/event-time";
import { formatInTimeZone } from "date-fns-tz";
import Link from "next/link";
import { notFound } from "next/navigation";
import { context } from "@/lib/auth";
import { appointmentWorkspace } from "@/lib/visits/service";
import { AppointmentExceptions } from "@/components/appointment-exceptions";
import { PageHeading, Badge } from "@/components/ui";
import { date, time } from "@/lib/format";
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
  const w = await appointmentWorkspace(ctx, id, page).catch((e) => {
      if (e.message === "Appointment not found.") notFound();
      throw e;
    }),
    a = w.appointment;
  return (
    <div className="billing-stack">
      <PageHeading
        title="Appointment details"
        description={`${a.patient.firstName} ${a.patient.lastName} · ${a.patient.mrn}`}
        action={
          <Link
            href={`/schedule?date=${formatInTimeZone(new Date(a.startsAt), w.timezone, "yyyy-MM-dd")}&view=day&provider=${a.providerId}&location=${a.locationId}`}
            className="button secondary"
          >
            Calendar
          </Link>
        }
      />
      {q.saved === "yes" && (
        <p className="notice" role="status">
          Appointment change saved.
        </p>
      )}
      <section className="card padded">
        <Badge status={a.status} />
        <h2>
          {date(a.startsAt, w.timezone)} · {time(a.startsAt, w.timezone)}–
          {time(a.endsAt, w.timezone)}
        </h2>
        <p>
          {a.providerName} · {a.locationName} · {a.reason}
        </p>
        <p>
          Version {a.version} · {a.confirmedAt ? "Confirmation recorded" : "Confirmation needed"}
        </p>
        <div className="billing-actions">
          <Link href={`/patients/${a.patientId}`}>Patient record</Link>
          {a.encounterId ? (
            <>
              <Link href={`/encounters/${a.encounterId}/closure`} className="button primary">
                Visit checkout
              </Link>
              {w.clinical && <Link href={`/encounters/${a.encounterId}`}>Exam</Link>}
            </>
          ) : w.canManage && ["SCHEDULED", "CANCELLED", "NO_SHOW"].includes(a.status) ? (
            <Link href={`/schedule?reschedule=${a.id}#new`} className="button primary">
              Find a new appointment time
            </Link>
          ) : null}
        </div>
      </section>
      <AppointmentExceptions key={a.version} initial={w} />
      <section className="card padded">
        <h2>Appointment revisions · {w.revisionCount}</h2>
        {w.revisions.map((r) => (
          <details className="work-history" key={r.id}>
            <summary>
              Version {r.version} · {r.kind.toLowerCase().replaceAll("_", " ")} · {r.actorName} ·{" "}
              {r.eventTime.interpretedAt
                ? eventStamp(r.eventTime.interpretedAt, w.timezone)
                : `${r.eventTime.originalValue} · original time basis unverified`}
            </summary>
            <EventTimeEvidence value={r.eventTime} timezone={w.timezone} />
            <p className="preserve">{r.reason}</p>
            <Revision before={r.before} after={r.after} timezone={w.timezone} />
          </details>
        ))}
        <nav className="billing-actions" aria-label="Appointment history pages">
          {page > 1 && <Link href={`/appointments/${id}?page=${page - 1}`}>Previous history</Link>}
          {page * 20 < w.revisionCount && (
            <Link href={`/appointments/${id}?page=${page + 1}`}>Next history</Link>
          )}
        </nav>
      </section>
    </div>
  );
}
function Revision({
  before,
  after,
  timezone,
}: {
  before: unknown;
  after: unknown;
  timezone: string;
}) {
  const a = before as Record<string, unknown> | null,
    b = after as Record<string, unknown>;
  const labels: Record<string, string> = {
    startsAt: "Start",
    endsAt: "End",
    providerName: "Provider",
    locationName: "Location",
    status: "Attendance",
    confirmedAt: "Confirmation",
    reason: "Visit reason",
  };
  const value = (k: string, v: unknown) =>
    v
      ? ["startsAt", "endsAt", "confirmedAt"].includes(k)
        ? eventStamp(String(v), timezone)
        : String(v)
      : "Not recorded";
  return (
    <dl className="work-changes">
      {Object.entries(labels)
        .filter(([k]) => !a || a[k] !== b[k])
        .map(([k, label]) => (
          <div key={k}>
            <dt>{label}</dt>
            <dd>
              {a ? value(k, a[k]) + " → " : ""}
              {value(k, b[k])}
            </dd>
          </div>
        ))}
    </dl>
  );
}

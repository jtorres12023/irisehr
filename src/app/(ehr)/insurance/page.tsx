import Link from "next/link";
import { context, can } from "@/lib/auth";
import { todayKey } from "@/lib/format";
import { daySchema, shiftDay } from "@/lib/scheduling/calendar";
import { insurancePreparation } from "@/lib/insurance/service";
import { PageHeading, NoAccess } from "@/components/ui";
export default async function InsurancePreparation({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; filter?: string }>;
}) {
  const ctx = await context();
  if (!can(ctx, "insurance")) return <NoAccess />;
  const params = await searchParams,
    day = daySchema.safeParse(params.date).success ? params.date! : todayKey(ctx.timezone),
    data = await insurancePreparation(ctx, day);
  const all = params.filter === "all",
    rows = data.appointments.filter((a) => all || !a.readiness.ready);
  return (
    <>
      <PageHeading
        eyebrow="UPCOMING VISITS"
        title="Insurance preparation"
        description={`Upcoming appointments · ${day} through ${shiftDay(day, 13)} · ${ctx.timezone}. Checks reflect recorded information; no payer is contacted.`}
        action={
          <Link href={`/schedule?date=${day}`} className="button secondary">
            Open schedule
          </Link>
        }
      />
      <section className="card padded">
        <div className="insurance-heading">
          <div>
            <h2>{all ? "All appointments" : "Needs attention"}</h2>
            <p>{rows.length} appointments in this 14-day window</p>
          </div>
          <form className="insurance-queue-filters">
            <label>
              Starting date
              <input type="date" name="date" defaultValue={day} required />
            </label>
            <label>
              Show
              <select name="filter" defaultValue={all ? "all" : "attention"}>
                <option value="attention">Needs attention</option>
                <option value="all">All appointments</option>
              </select>
            </label>
            <button className="button secondary">View appointments</button>
          </form>
        </div>
        {data.more && (
          <p className="notice">
            More than 500 appointments exist in this window. Move the starting date forward to
            review later visits.
          </p>
        )}
        {!rows.length && (
          <p className="compact-empty">
            {all
              ? "No appointments in this window."
              : "No unresolved preparation tasks in the appointments shown."}
          </p>
        )}
        <div className="insurance-queue">
          {rows.map((a) => (
            <article key={a.id} className="insurance-queue-row">
              <div>
                <strong>
                  {new Intl.DateTimeFormat("en-US", {
                    timeZone: ctx.timezone,
                    month: "short",
                    day: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                  }).format(new Date(a.startsAt))}
                </strong>
                <p>
                  <Link href={`/patients/${a.patientId}`}>{a.patientName}</Link> · {a.mrn}
                </p>
              </div>
              <div>
                <span
                  className={`insurance-readiness-badge ${a.readiness.ready ? "ready" : "needs-attention"}`}
                >
                  {a.readiness.label}
                </span>
                {!!a.readiness.tasks.length && (
                  <ul>
                    {a.readiness.tasks.map((task) => (
                      <li key={task}>{task}</li>
                    ))}
                  </ul>
                )}
              </div>
              <Link
                href={`/patients/${a.patientId}/insurance?appointment=${a.id}`}
                className="button secondary small"
              >
                Review insurance
              </Link>
            </article>
          ))}
        </div>
      </section>
    </>
  );
}

import Link from "next/link";
import { context, can } from "@/lib/auth";
import { recallOpeningChoices, openingSuggestions } from "@/lib/recalls/service";
import { scheduleOptions } from "@/lib/scheduling/service";
import { PageHeading, NoAccess } from "@/components/ui";
import { RecallBooking } from "@/components/recall-booking";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string>>;
}) {
  const ctx = await context();
  if (!can(ctx, "schedule")) return <NoAccess />;
  const q = await searchParams,
    options = await scheduleOptions(ctx),
    choices = await recallOpeningChoices(ctx),
    cancel = choices.cancellations.find((a) => a.id === q.cancellationId),
    input = {
      providerId: q.providerId ?? cancel?.providerId ?? options.providers[0]?.id ?? "",
      locationId: q.locationId ?? cancel?.locationId ?? options.locations[0]?.id ?? "",
      localStartsAt: q.localStartsAt ?? cancel?.localStartsAt ?? "",
      minutes: q.minutes ?? cancel?.minutes ?? 30,
      cancellationId: q.cancellationId ?? "",
    };
  let w = null,
    error = "";
  if (input.localStartsAt) {
    try {
      w = await openingSuggestions(ctx, input);
    } catch (e) {
      error = e instanceof Error ? e.message : "Opening unavailable.";
    }
  }
  return (
    <>
      <PageHeading
        title="Match an appointment opening"
        eyebrow="Recall & waitlist"
        description={`Suggestions are ordered by follow-up/request date, then entry age. Times use ${ctx.timezone}; nothing is held or sent.`}
        action={
          <Link className="button secondary" href="/recalls">
            Back to worklist
          </Link>
        }
      />
      <section className="card padded stack">
        <form action="/recalls/openings" className="form-grid">
          <label>
            Cancelled appointment (next 90 days)
            <select
              name="cancellationId"
              aria-label="Cancelled appointment (next 90 days)"
              defaultValue={q.cancellationId ?? ""}
            >
              <option value="">Enter a manual opening below</option>
              {choices.cancellations.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.localStartsAt.replace("T", " ")} · {a.minutes} min ·{" "}
                  {options.providers.find((p) => p.id === a.providerId)?.name}
                </option>
              ))}
            </select>
          </label>
          <button className="button secondary">Use cancellation</button>
        </form>
        <form key={JSON.stringify(input)} action="/recalls/openings" className="form-grid">
          <input type="hidden" name="cancellationId" value={input.cancellationId} />
          <label>
            Opening provider
            <select name="providerId" aria-label="Opening provider" defaultValue={input.providerId}>
              {options.providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Opening location
            <select name="locationId" aria-label="Opening location" defaultValue={input.locationId}>
              {options.locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Opening starts
            <input
              type="datetime-local"
              required
              name="localStartsAt"
              defaultValue={input.localStartsAt}
            />
          </label>
          <label>
            Opening length (minutes)
            <input
              type="number"
              name="minutes"
              min={10}
              max={180}
              required
              defaultValue={input.minutes}
            />
          </label>
          <button className="button primary">Find matching requests</button>
        </form>
        {input.cancellationId && (
          <p className="muted">
            This opening is tied to the selected cancellation. Choose manual opening above to review
            a different time.
          </p>
        )}
      </section>
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      {w && (
        <section className="card padded stack">
          <h2>{w.matches.length} matching requests</h2>
          {!w.matches.length && (
            <p>
              No current eligible preferences match this opening. Review the provider, location,
              working hours and patient availability.
            </p>
          )}
          {w.matches.map((m, i) => (
            <article className="card padded stack" key={m.row.recordId}>
              <h3>
                {m.patient.firstName} {m.patient.lastName} · {m.patient.mrn}
              </h3>
              <p>
                {m.row.label} · {m.row.kind} · {m.preferences.duration} minutes
              </p>
              <Link href={`/patients/${m.row.patientId}/recalls?entry=${m.row.recordId}`}>
                Review full request and contact history
              </Link>
              <details>
                <summary>Review and confirm booking</summary>
                <RecallBooking w={w!} index={i} />
              </details>
            </article>
          ))}
        </section>
      )}
    </>
  );
}

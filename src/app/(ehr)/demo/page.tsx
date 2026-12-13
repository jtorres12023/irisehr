import Link from "next/link";
import { notFound } from "next/navigation";
import { context, can } from "@/lib/auth";
import { inPractice } from "@/lib/db";
import { todayKey, birthDate } from "@/lib/format";
import {
  defaultDemoDay,
  demoDateContext,
  demoGuideSections,
  featuredWalkthroughs,
} from "@/lib/demo/presentation";
import { PageHeading } from "@/components/ui";
export default async function DemoWalkthrough() {
  if (
    !["demo", "e2e"].includes(process.env.IRIS_RUN_CONTEXT || "") &&
    process.env.IRIS_HOSTED_DEMO !== "1"
  )
    notFound();
  const ctx = await context({ allowTimeClockOnly: true }),
    dates = demoDateContext(process.env.IRIS_DEMO_ANCHOR || defaultDemoDay, todayKey(ctx.timezone));
  const data = await inPractice(ctx.practiceId, async (tx) => {
    const membership = await tx.membership.findFirstOrThrow({
      where: { practiceId: ctx.practiceId, userId: ctx.userId, active: true },
    });
    const patients = can(ctx, "patients")
      ? await tx.patient.findMany({
          where: {
            practiceId: ctx.practiceId,
            mrn: { in: featuredWalkthroughs.map((s) => s.mrn) },
          },
          select: { id: true, firstName: true, lastName: true, mrn: true },
          orderBy: { mrn: "asc" },
        })
      : [];
    return { patients, manager: membership.timekeepingManager || ctx.roles.includes("ADMIN") };
  });
  const sections = demoGuideSections(ctx, data.manager);
  return (
    <div className="billing-stack demo-walkthrough">
      <PageHeading
        eyebrow={ctx.practiceName}
        title="Sample workflows"
        description="Follow the practice examples using your current staff permissions."
      />
      <section className="card padded stack" aria-labelledby="sample-dates">
        <h2 id="sample-dates">Choose the right dates</h2>
        <p>
          Today is {birthDate(dates.today)}. The sample clinic day is {birthDate(dates.anchor)}. The
          application clock keeps running; historical visits, approvals and financial postings
          retain their recorded dates.
        </p>
        {can(ctx, "readSchedule") && (
          <div className="button-group">
            <Link className="button primary" href={`/schedule?date=${dates.anchor}&view=day`}>
              Open sample clinic day
            </Link>
            <Link className="button secondary" href={`/schedule?date=${dates.today}&view=week`}>
              Open current week
            </Link>
          </div>
        )}
        <dl className="settings-list">
          <div>
            <dt>Sample appointment range</dt>
            <dd>
              {birthDate(dates.anchor)}–{birthDate(dates.scheduleThrough)}; later recall bookings
              remain on their own dates.
            </dd>
          </div>
          <div>
            <dt>Published staffing examples</dt>
            <dd>
              {birthDate(dates.staffFrom)}–{birthDate(dates.staffThrough)}
            </dd>
          </div>
          <div>
            <dt>Approved hours example</dt>
            <dd>
              {birthDate(dates.timeFrom)}–{birthDate(dates.timeThrough)}; the following week
              contains separate paid-time designations.
            </dd>
          </div>
        </dl>
        {dates.dateStatus === "CALENDAR_WINDOW_ELAPSED" && (
          <p role="note">
            The sample appointment window has elapsed. Browse its original dates, or add future
            appointments through the normal scheduling workflow.
          </p>
        )}
      </section>
      <div className="dashboard-grid">
        {sections.map((s) => (
          <section className="card padded stack" key={s.title}>
            <h2>{s.title}</h2>
            <ul>
              {s.links.map((l) => (
                <li key={l.href}>
                  <Link href={l.href}>{l.label}</Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      {can(ctx, "patients") && (
        <section className="card padded stack">
          <h2>Featured patient journeys</h2>
          {data.patients.length ? (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Patient</th>
                    <th>Operational examples</th>
                    {can(ctx, "readChart") && <th>Clinical examples</th>}
                  </tr>
                </thead>
                <tbody>
                  {data.patients.map((p) => {
                    const s = featuredWalkthroughs.find((s) => s.mrn === p.mrn)!;
                    return (
                      <tr key={p.id}>
                        <td>
                          <Link href={`/patients/${p.id}`}>
                            {p.firstName} {p.lastName}
                          </Link>
                          <br />
                          <small>{p.mrn}</small>
                        </td>
                        <td>
                          {can(ctx, "billing")
                            ? s.operations
                            : "Open the patient record for the sections available to your role."}
                        </td>
                        {can(ctx, "readChart") && <td>{s.clinical}</td>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p>
              No featured walkthrough patients belong to the selected practice. Switch practices to
              review its sample stories.
            </p>
          )}
        </section>
      )}
      <section className="card padded stack">
        <h2>Reading these examples</h2>
        <p>
          These are authored fictional records. Unknown history, pending review, simulator responses
          and unavailable controls are intentional. Saved reports belong to their creator. Generated
          statements, handoff examples and local messages do not establish real delivery or money
          movement.
        </p>
        <p>
          Use the existing dates when comparing saved reports, time exports and original PDFs.
          Booking a follow-up completes the scheduling handoff, not the clinical plan. Signed
          records and posted history are preserved when the demo is maintained.
        </p>
      </section>
    </div>
  );
}

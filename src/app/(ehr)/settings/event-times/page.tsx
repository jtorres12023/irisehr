import { context, can } from "@/lib/auth";
import { timestampIntegrity } from "@/lib/timestamp-evidence";
import { eventStamp } from "@/lib/event-time";
import { PageHeading, NoAccess } from "@/components/ui";
export default async function EventTimes() {
  const ctx = await context();
  if (!can(ctx, "audit")) return <NoAccess />;
  const report = await timestampIntegrity(ctx);
  return (
    <div className="billing-stack">
      <PageHeading
        title="Event time evidence"
        description="UTC storage contracts and preserved historical uncertainty. No original record is rewritten."
      />
      <section className="card padded stack">
        <h2>Current practice evidence</h2>
        <p>
          Counts show the latest evidence entry for each recorded field in this practice. They are
          not a clinical review or a claim that every historical timezone can be recovered.
        </p>
        <ul>
          {report.states.map((s) => (
            <li key={s.kind}>
              {s.kind === "UNVERIFIED"
                ? "Original time basis unverified"
                : s.kind === "UTC_CONTRACT"
                  ? "Forward UTC storage contract"
                  : "Investigated interpretation"}
              : {s.count}
            </li>
          ))}
        </ul>
        <p>
          Legacy fields keep their exact original values. Appointment history shows investigated
          interpretations separately and labels unverified values. Other historical event timestamps
          without attached evidence remain unverified; no blanket timezone offset is applied.
        </p>
        <p>
          Investigation entries are appended through the local owner tool using an exact source
          hash, prior evidence ID, timezone basis, reason and supporting evidence. The runtime role
          cannot write or edit this metadata.
        </p>
      </section>
      <section className="card">
        <div className="card-header">
          <h2>Reviewed UTC instant defaults · {report.policies.length}</h2>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Record / field</th>
                <th>Meaning</th>
                <th>Contract recorded</th>
              </tr>
            </thead>
            <tbody>
              {report.policies.map((p) => (
                <tr key={p.sourceTable + "." + p.sourceColumn}>
                  <td>
                    {p.sourceTable}.{p.sourceColumn}
                  </td>
                  <td>{p.classification}</td>
                  <td>{eventStamp(p.effectiveAt, ctx.timezone)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

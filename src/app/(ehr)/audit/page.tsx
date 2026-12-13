import { context, can, audit } from "@/lib/auth";
import { inPractice } from "@/lib/db";
import { PageHeading, NoAccess } from "@/components/ui";
export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const ctx = await context();
  if (!can(ctx, "audit")) return <NoAccess />;
  const page = Math.max(1, Math.min(10000, Number((await searchParams).page) || 1));
  const events = await inPractice(ctx.practiceId, async (tx) => {
    await audit(tx, ctx, "AUDIT_VIEWED", "Practice", ctx.practiceId);
    return tx.auditEvent.findMany({
      where: { practiceId: ctx.practiceId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 100,
      skip: (page - 1) * 100,
    });
  });
  return (
    <>
      <PageHeading
        eyebrow="ACCOUNTABILITY"
        title="Every action has a history."
        description="Append-only application audit records. Event detail excludes clinical narrative. Times shown in UTC."
      />
      <section className="card">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Timestamp (UTC)</th>
                <th>Actor</th>
                <th>Action</th>
                <th>Record</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.id}>
                  <td className="mono">
                    {e.createdAt.toISOString().replace("T", " ").slice(0, 19)}
                  </td>
                  <td>{e.actorName}</td>
                  <td>
                    <span className="audit-action">{e.action.replaceAll("_", " ")}</span>
                  </td>
                  <td>
                    <span>{e.entityType}</span>
                    <small className="record-id">{e.entityId}</small>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="pagination">
          <span>Page {page} · up to 100 events per page</span>
          <div>
            {page > 1 && (
              <a className="button secondary small" href={`/audit?page=${page - 1}`}>
                Previous
              </a>
            )}
            {events.length === 100 && (
              <a className="button secondary small" href={`/audit?page=${page + 1}`}>
                Next
              </a>
            )}
          </div>
        </div>
      </section>
    </>
  );
}

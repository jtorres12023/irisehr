import { rxAccess, prescriptionStates } from "@/lib/prescriptions/lifecycle";
import Link from "next/link";
import { Plus } from "lucide-react";
import { context, can, audit } from "@/lib/auth";
import { inPractice } from "@/lib/db";
import { date, birthDate } from "@/lib/format";
import { PageHeading, Badge, Empty, NoAccess } from "@/components/ui";
export default async function Prescriptions() {
  const ctx = await context();
  if (!can(ctx, "readChart")) return <NoAccess />;
  const prescriptions = await inPractice(ctx.practiceId, async (tx) => {
    await rxAccess(tx, ctx);
    const rows = await tx.prescription.findMany({
      where: { practiceId: ctx.practiceId },
      include: { patient: { select: { firstName: true, lastName: true } }, release: true },
      orderBy: { issuedAt: "desc" },
      take: 100,
    });
    await audit(tx, ctx, "PRESCRIPTIONS_VIEWED", "Practice", ctx.practiceId);
    const states = await prescriptionStates(tx, ctx, rows);
    return rows.map((row) => ({ ...row, state: states[row.id] }));
  });
  return (
    <>
      <PageHeading
        eyebrow="OPTICAL PRESCRIPTIONS"
        title="Clear prescriptions. Complete records."
        description="Final spectacle and contact lens prescriptions, with paper-release tracking. Most recent 100 shown."
        action={
          <div className="button-group">
            <Link className="button secondary" href="/prescriptions/releases">
              Release queue
            </Link>
            {can(ctx, "sign") && (
              <Link href="/prescriptions/new" className="button primary">
                <Plus size={16} /> New prescription
              </Link>
            )}
          </div>
        }
      />
      <section className="card">
        {prescriptions.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Patient</th>
                  <th>Type</th>
                  <th>Issued</th>
                  <th>Expires</th>
                  <th>Status</th>
                  <th>Release</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {prescriptions.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <strong>
                        {p.patient.firstName} {p.patient.lastName}
                      </strong>
                    </td>
                    <td>{p.kind === "SPECTACLE" ? "Spectacle" : "Contact lens"}</td>
                    <td>{date(p.issuedAt)}</td>
                    <td>{birthDate(p.expiresAt)}</td>
                    <td>
                      <Badge status={p.state} />
                    </td>
                    <td>
                      <Badge status={p.release ? "RELEASED" : "RELEASE_PENDING"} />
                    </td>
                    <td>
                      <Link href={`/prescriptions/${p.id}`} className="text-link">
                        View prescription
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty
            title="No prescriptions yet"
            description="Issue a final prescription from a patient chart or this workspace."
          />
        )}
      </section>
    </>
  );
}

import Link from "next/link";
import { context, can } from "@/lib/auth";
import { consentInbox } from "@/lib/clinical-portal/service";
import { PageHeading, NoAccess, Badge } from "@/components/ui";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string }>;
}) {
  const ctx = await context();
  if (!can(ctx, "readChart")) return <NoAccess />;
  const rows = await consentInbox(ctx),
    q = await searchParams,
    term = (q.q ?? "").trim().toLowerCase(),
    status = q.status === "ALL" ? "ALL" : "PENDING",
    filtered = rows.filter(
      (r) =>
        (status === "ALL" || r.review !== "REVIEWED") &&
        `${r.firstName} ${r.lastName} ${r.mrn}`.toLowerCase().includes(term),
    );
  return (
    <>
      <PageHeading
        title="Clinical consent review"
        eyebrow="Patient portal"
        description="Latest patient decisions awaiting clinical review. Private staff notes remain in the chart."
        action={
          <Link className="button secondary" href="/intake">
            Patient intake
          </Link>
        }
      />
      <section className="card padded stack">
        <form action="/clinical-consents" className="form-grid">
          <label>
            Patient name or MRN
            <input name="q" defaultValue={q.q} maxLength={100} />
          </label>
          <label>
            Review status
            <select aria-label="Review status" name="status" defaultValue={status}>
              <option value="PENDING">Pending / follow-up</option>
              <option value="ALL">All latest responses</option>
            </select>
          </label>
          <button className="button secondary">Find responses</button>
        </form>
        <p>{filtered.length} responses shown</p>
        {filtered.length === 0 ? (
          <p>No matching consent responses.</p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Patient</th>
                  <th>Form</th>
                  <th>Decision</th>
                  <th>Review</th>
                  <th>Received</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <Link href={`/patients/${r.patientId}/clinical-portal#consents`}>
                        {r.firstName} {r.lastName}
                      </Link>
                      <p>{r.mrn}</p>
                    </td>
                    <td>{r.title}</td>
                    <td>
                      <Badge status={r.decision} />
                    </td>
                    <td>
                      <Badge status={r.review} />
                    </td>
                    <td>{r.createdAt.toISOString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

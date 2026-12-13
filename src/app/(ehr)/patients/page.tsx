import Link from "next/link";
import { UsersRound } from "lucide-react";
import { context, can } from "@/lib/auth";
import { patientDirectory } from "@/lib/patients/directory";
import { PatientDirectorySearch } from "@/components/patient-directory-search";
import { age, birthDate } from "@/lib/format";
import { PageHeading, NewPatientLink, Empty } from "@/components/ui";

export default async function Patients({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  const ctx = await context(),
    params = await searchParams;
  const data = await patientDirectory(ctx, params);
  const { q, page } = data;
  return (
    <>
      <PageHeading
        eyebrow="PATIENT WORKSPACE"
        title="People, before paperwork."
        description={`${data.count} ${q ? "matching" : "registered"} patient records in your practice.`}
        action={<NewPatientLink />}
      />
      <section className="card">
        <div className="table-toolbar">
          <PatientDirectorySearch key={JSON.stringify([ctx.practiceId, q, page])} query={q} />
          <span className="muted">
            <UsersRound size={16} /> Practice directory
          </span>
        </div>
        {data.patients.length ? (
          <>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Patient</th>
                    <th>Record number</th>
                    <th>Date of birth</th>
                    <th>Phone</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.patients.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <Link href={`/patients/${p.id}`} className="patient-cell">
                          <span className="patient-avatar">
                            {p.firstName[0]}
                            {p.lastName[0]}
                          </span>
                          <strong>
                            {p.lastName}, {p.firstName}
                          </strong>
                        </Link>
                      </td>
                      <td className="mono muted-text">{p.mrn}</td>
                      <td>
                        {birthDate(p.dateOfBirth)}{" "}
                        <small className="muted-text">· {age(p.dateOfBirth)} yrs</small>
                      </td>
                      <td>{p.phone || "—"}</td>
                      <td>
                        <Link href={`/patients/${p.id}`} className="text-link">
                          {can(ctx, "readChart") ? "View chart" : "View details"}
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="pagination">
              <span>
                Page {page} · {data.count} records
              </span>
              <div>
                {page > 1 && (
                  <Link
                    className="button secondary small"
                    href={`/patients?q=${encodeURIComponent(q)}&page=${page - 1}`}
                  >
                    Previous
                  </Link>
                )}
                {page * 25 < data.count && (
                  <Link
                    className="button secondary small"
                    href={`/patients?q=${encodeURIComponent(q)}&page=${page + 1}`}
                  >
                    Next
                  </Link>
                )}
              </div>
            </div>
          </>
        ) : (
          <Empty
            title="No patients found"
            description="Try a different search or add a new patient."
            action={<NewPatientLink />}
          />
        )}
      </section>
    </>
  );
}

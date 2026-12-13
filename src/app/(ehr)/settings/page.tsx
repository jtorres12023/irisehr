import Link from "next/link";
import { context, can } from "@/lib/auth";
import { db } from "@/lib/db";
import { PageHeading, NoAccess, Badge } from "@/components/ui";
import { ActionForm } from "@/components/forms";
import { membershipAction } from "@/app/actions";
export default async function SettingsPage() {
  const ctx = await context();
  if (!can(ctx, "settings")) return <NoAccess />;
  const memberships = await db.membership.findMany({
    where: { practiceId: ctx.practiceId },
    include: { user: { select: { name: true, email: true, id: true } } },
    orderBy: { id: "asc" },
  });
  return (
    <>
      <PageHeading
        action={
          <div className="button-group">
            <Link className="button secondary" href="/settings/event-times">
              Event time evidence
            </Link>
            <Link className="button secondary" href="/settings/clinical-messaging">
              Clinical messaging
            </Link>
            <Link className="button secondary" href="/settings/consent-forms">
              Clinical consent forms
            </Link>
            <Link className="button secondary" href="/settings/order-catalog">
              Test order catalog
            </Link>
            <Link className="button primary" href="/settings/integrations">
              Instrument connections
            </Link>
          </div>
        }
        eyebrow="PRACTICE ADMINISTRATION"
        title="The people behind the care."
        description="Review team roles and revoke practice access. Accounts and roles are provisioned through the development seed in this release."
      />
      <div className="notice">
        Development identity adapter · Cognito, MFA, invitations, and production infrastructure are
        required before live deployment.
      </div>
      <section className="card">
        <div className="card-header">
          <div>
            <h2>{ctx.practiceName}</h2>
            <p>
              {ctx.address} · {ctx.timezone}
            </p>
          </div>
          <Badge status="SYNTHETIC" />
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Team member</th>
                <th>Roles</th>
                <th>Access</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {memberships.map((m) => (
                <tr key={m.id}>
                  <td>
                    <strong>{m.user.name}</strong>
                    <small className="record-id">{m.user.email}</small>
                  </td>
                  <td>
                    {m.roles.map((r) => (
                      <span className="role-pill" key={r}>
                        {r.replaceAll("_", " ").toLowerCase()}
                      </span>
                    ))}
                  </td>
                  <td>
                    <Badge status={m.active ? "ACTIVE" : "REVOKED"} />
                  </td>
                  <td>
                    {m.user.id !== ctx.userId && (
                      <ActionForm
                        action={membershipAction}
                        label={m.active ? "Revoke access" : "Restore access"}
                        variant="secondary small"
                      >
                        <input type="hidden" name="membershipId" value={m.id} />
                        <input type="hidden" name="active" value={String(!m.active)} />
                      </ActionForm>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="card padded">
        <h2>Development controls</h2>
        <dl className="details-grid">
          <div>
            <dt>Patient information</dt>
            <dd>Synthetic only</dd>
          </div>
          <div>
            <dt>Clinical deletion</dt>
            <dd>Disabled</dd>
          </div>
          <div>
            <dt>Clinical records</dt>
            <dd>Immutable after signing; addenda supported</dd>
          </div>
          <div>
            <dt>File access</dt>
            <dd>Quarantined until local malware scan</dd>
          </div>
        </dl>
      </section>
    </>
  );
}

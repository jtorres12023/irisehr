import Link from "next/link";
import { context, can, audit } from "@/lib/auth";
import { inPractice } from "@/lib/db";
import { PageHeading, NoAccess, Badge } from "@/components/ui";
import { ActionForm, Field } from "@/components/forms";
import { CredentialForm } from "@/components/instrument-forms";
import {
  connectionAction,
  disableConnectionAction,
  revokeCredentialAction,
} from "@/app/instrument-actions";
export default async function Integrations() {
  const ctx = await context();
  if (!can(ctx, "settings")) return <NoAccess />;
  const devices = await inPractice(ctx.practiceId, async (tx) => {
    await audit(tx, ctx, "CONNECTION_SETTINGS_VIEWED", "Practice", ctx.practiceId);
    return tx.deviceConnection.findMany({
      where: { practiceId: ctx.practiceId },
      include: {
        credentials: {
          select: { id: true, active: true, expiresAt: true, createdAt: true },
          orderBy: { createdAt: "desc" },
        },
      },
      orderBy: { createdAt: "asc" },
    });
  });
  return (
    <>
      <PageHeading
        eyebrow="PRACTICE CONNECTIONS"
        title="A common doorway for your instruments."
        description="Register logical sources and issue credentials limited to submitting measurement batches."
        action={
          <Link href="/settings" className="button secondary">
            Practice settings
          </Link>
        }
      />
      <div className="notice">
        Connections accept normalized measurements. A registered connection does not establish
        compatibility with a physical device. Vendor-specific adapters follow after interface
        documentation is available.
      </div>
      <div className="dashboard-grid">
        <div className="stack">
          {devices.map((d) => (
            <section className="card padded" key={d.id}>
              <div className="refraction-record-heading">
                <div>
                  <h2>{d.name}</h2>
                  <p className="muted-text">
                    {d.manufacturer || "Generic source"} {d.model} · {d.kind.toLowerCase()}
                  </p>
                </div>
                <Badge status={d.active ? "ACTIVE" : "REVOKED"} />
              </div>
              <p className="muted-text">
                Last result: {d.lastReceivedAt?.toISOString() || "None received"}
              </p>
              <small className="mono wrap">Connection ID: {d.id}</small>
              <div className="credential-list">
                {d.credentials.map((c) => (
                  <div className="credential-row" key={c.id}>
                    <div>
                      <strong>Ingest credential</strong>
                      <small>
                        Created {c.createdAt.toISOString().slice(0, 10)} · expires{" "}
                        {c.expiresAt.toISOString().slice(0, 10)}
                      </small>
                    </div>
                    <Badge status={c.active && c.expiresAt > new Date() ? "ACTIVE" : "REVOKED"} />
                    {c.active && (
                      <ActionForm
                        action={revokeCredentialAction}
                        label="Revoke token"
                        variant="secondary small"
                      >
                        <input type="hidden" name="credentialId" value={c.id} />
                      </ActionForm>
                    )}
                  </div>
                ))}
              </div>
              {d.active && (
                <>
                  <CredentialForm connectionId={d.id} />
                  <div className="connection-disable">
                    <ActionForm
                      action={disableConnectionAction}
                      label="Disable connection and revoke tokens"
                      variant="ghost small"
                    >
                      <input type="hidden" name="connectionId" value={d.id} />
                    </ActionForm>
                  </div>
                </>
              )}
            </section>
          ))}
        </div>
        <aside className="card padded align-start">
          <h2>Register a connection</h2>
          <ActionForm action={connectionAction} label="Register source" className="stack">
            <Field label="Connection name">
              <input
                name="name"
                minLength={2}
                maxLength={100}
                required
                placeholder="Exam room 1 refraction"
              />
            </Field>
            <Field label="Manufacturer">
              <input name="manufacturer" maxLength={100} />
            </Field>
            <Field label="Model">
              <input name="model" maxLength={100} />
            </Field>
            <Field label="Connection type">
              <select name="kind">
                <option value="GENERIC">Generic file / HTTP source</option>
                <option value="SIMULATOR">Synthetic device simulator</option>
              </select>
            </Field>
          </ActionForm>
        </aside>
      </div>
    </>
  );
}

import Link from "next/link";
import { Download, Radio, Inbox } from "lucide-react";
import { context, can, audit } from "@/lib/auth";
import { inPractice } from "@/lib/db";
import { type InstrumentEnvelope, stageLabels } from "@/lib/instruments/contract";
import { PageHeading, Badge, Empty, NoAccess } from "@/components/ui";
import { ActionForm, Field } from "@/components/forms";
import { uploadInstrumentAction, simulateInstrumentAction } from "@/app/instrument-actions";
export default async function Imports({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; page?: string }>;
}) {
  const ctx = await context();
  if (!can(ctx, "readChart")) return <NoAccess />;
  const params = await searchParams;
  const status = ["PENDING", "ERROR", "ACCEPTED", "REJECTED"].includes(params.status || "")
    ? (params.status as "PENDING" | "ERROR" | "ACCEPTED" | "REJECTED")
    : undefined;
  const page = Math.max(1, Math.min(10000, Math.floor(Number(params.page) || 1)));
  const data = await inPractice(ctx.practiceId, async (tx) => {
    const batches = await tx.instrumentImport.findMany({
      where: { practiceId: ctx.practiceId, ...(status ? { status } : {}) },
      select: {
        id: true,
        status: true,
        receivedAt: true,
        sourceMessageId: true,
        normalized: true,
        sourceSnapshot: true,
      },
      orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
      take: 25,
      skip: (page - 1) * 25,
    });
    const connections = await tx.deviceConnection.findMany({
      where: { practiceId: ctx.practiceId, active: true },
      select: { id: true, name: true, kind: true },
      orderBy: { name: "asc" },
    });
    const counts = await tx.instrumentImport.groupBy({
      by: ["status"],
      where: { practiceId: ctx.practiceId },
      _count: { _all: true },
    });
    await audit(tx, ctx, "INSTRUMENT_INBOX_VIEWED", "Practice", ctx.practiceId);
    return { batches, connections, counts };
  });
  const count = (s: string) => data.counts.find((c) => c.status === s)?._count._all || 0;
  return (
    <>
      <PageHeading
        eyebrow="INSTRUMENT WORKSPACE"
        title="Measurements, ready for review."
        description="One inbox for device-neutral results. Confirm the patient and encounter before accepting readings."
        action={
          can(ctx, "settings") && (
            <Link href="/settings/integrations" className="button secondary">
              <Radio size={16} /> Manage connections
            </Link>
          )
        }
      />
      <div className="import-stats">
        {["PENDING", "ERROR", "ACCEPTED", "REJECTED"].map((s) => (
          <Link
            className={`card import-stat ${status === s ? "selected" : ""}`}
            href={`/imports?status=${s}`}
            key={s}
          >
            <span>
              {s === "PENDING"
                ? "Awaiting review"
                : s === "ERROR"
                  ? "Needs format correction"
                  : s.toLowerCase()}
            </span>
            <strong>{count(s)}</strong>
          </Link>
        ))}
      </div>
      <div className="dashboard-grid">
        <section className="card align-start">
          <div className="card-header">
            <div>
              <h2>Received results</h2>
              <p>{status ? status.toLowerCase() + " imports" : "All imports"} · newest first</p>
            </div>
            {status && (
              <Link className="text-link" href="/imports">
                Show all
              </Link>
            )}
          </div>
          {data.batches.length ? (
            <>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Source / received</th>
                      <th>Patient identifier</th>
                      <th>Stage</th>
                      <th>Status</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {data.batches.map((batch) => {
                      const envelope = batch.normalized as InstrumentEnvelope | null,
                        source = batch.sourceSnapshot as { name: string };
                      return (
                        <tr key={batch.id}>
                          <td>
                            <strong>{source.name}</strong>
                            <small className="record-id">{batch.receivedAt.toISOString()}</small>
                          </td>
                          <td>
                            {envelope?.patient?.sourceId || "Not supplied"}
                            <small className="record-id">
                              {envelope?.patient?.name || "Identity requires review"}
                            </small>
                          </td>
                          <td>
                            {envelope ? stageLabels[envelope.refraction.stage] : "Invalid format"}
                          </td>
                          <td>
                            <Badge status={batch.status} />
                          </td>
                          <td>
                            <Link className="text-link" href={`/imports/${batch.id}`}>
                              Review import
                            </Link>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="pagination">
                <span>Page {page} · 25 per page</span>
                <div>
                  {page > 1 && (
                    <Link
                      className="button secondary small"
                      href={`/imports?page=${page - 1}${status ? `&status=${status}` : ""}`}
                    >
                      Previous
                    </Link>
                  )}
                  {data.batches.length === 25 && (
                    <Link
                      className="button secondary small"
                      href={`/imports?page=${page + 1}${status ? `&status=${status}` : ""}`}
                    >
                      Next
                    </Link>
                  )}
                </div>
              </div>
            </>
          ) : (
            <Empty
              title="Your inbox is clear"
              description="Upload a supported file or send a simulated result to exercise the review workflow."
            />
          )}
        </section>
        <aside className="stack">
          <section className="card padded">
            <h2>
              <Download size={18} /> Import a file
            </h2>
            <p className="muted-text">
              UTF-8 JSON or CSV, up to 100 KB. Use the documented Iris format; vendor exports need a
              matching adapter.
            </p>
            {data.connections.length ? (
              <ActionForm
                action={uploadInstrumentAction}
                label="Upload for review"
                className="stack"
              >
                <Field label="Source connection">
                  <select name="connectionId" required>
                    {data.connections.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="File format">
                  <select name="format">
                    <option value="JSON">Iris JSON v1</option>
                    <option value="CSV">Iris CSV v1</option>
                  </select>
                </Field>
                <Field label="Measurement file">
                  <input
                    name="file"
                    type="file"
                    accept=".json,.csv,application/json,text/csv"
                    required
                  />
                </Field>
                <div className="button-group">
                  <a className="text-link" href="/examples/refraction.json" download>
                    JSON example
                  </a>
                  <a className="text-link" href="/examples/refraction.csv" download>
                    CSV example
                  </a>
                </div>
              </ActionForm>
            ) : (
              <p>Ask a practice administrator to register a connection.</p>
            )}
          </section>
          <section className="card padded">
            <h2>
              <Radio size={18} /> Simulated device
            </h2>
            <p className="muted-text">
              Send synthetic refraction readings through the same validation and inbox pipeline.
            </p>
            {data.connections.some((d) => d.kind === "SIMULATOR") ? (
              <ActionForm
                action={simulateInstrumentAction}
                label="Send simulated result"
                className="stack"
              >
                <Field label="Simulator">
                  <select name="connectionId">
                    {data.connections
                      .filter((d) => d.kind === "SIMULATOR")
                      .map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                  </select>
                </Field>
                <Field label="Simulated measurement type">
                  <select name="simulationStage">
                    <option value="SUBJECTIVE">Subjective refraction</option>
                    <option value="OBJECTIVE">Objective autorefraction + keratometry</option>
                  </select>
                </Field>
                <Field label="Source patient identifier">
                  <input name="sourcePatientId" defaultValue="MV-1001" maxLength={120} />
                </Field>
              </ActionForm>
            ) : (
              <p>Register a simulator connection in practice settings.</p>
            )}
          </section>
          <div className="notice">
            <Inbox size={17} /> Readings are stored separately from existing findings and
            prescriptions. Acceptance requires the assigned optometrist.
          </div>
        </aside>
      </div>
    </>
  );
}

import Link from "next/link";
import { notFound } from "next/navigation";
import { context, can } from "@/lib/auth";
import { opticalDetail } from "@/lib/optical/service";
import { birthDate, date } from "@/lib/format";
import { money } from "@/lib/billing/contract";
import { PageHeading, NoAccess, Badge } from "@/components/ui";
import { PrintButton } from "@/components/forms";
import { OpticalActionForm } from "@/components/optical-action-form";
export default async function Order({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await context();
  if (!can(ctx, "billing")) return <NoAccess />;
  const { id } = await params;
  let s;
  try {
    s = await opticalDetail(ctx, id);
  } catch (e) {
    if (e instanceof Error && e.message === "Optical order not found.") notFound();
    throw e;
  }
  const rx = s.data.prescription as { kind: string; providerName: string; expiresAt: string };
  return (
    <div className="clinical-workspace optical-workspace stack">
      <PageHeading
        eyebrow={s.order.status === "QUOTE" ? "QUOTE — NO SALE OR STOCK HOLD" : "OPTICAL ORDER"}
        title={`${s.patient.firstName} ${s.patient.lastName}`}
        description={`${s.patient.mrn} · DOB ${birthDate(s.patient.dateOfBirth)} · Order ${id.slice(-8)} · version ${s.order.version}`}
        action={
          <div className="button-group no-print">
            <Link className="button secondary" href={`/optical?patient=${s.patient.id}`}>
              Patient optical orders
            </Link>
            <PrintButton />
            {s.order.status === "QUOTE" && (
              <Link
                className="button secondary"
                href={`/optical/new?patient=${s.patient.id}&edit=${id}`}
              >
                Revise quote
              </Link>
            )}
            {["DELIVERED", "RETURNED"].includes(s.order.status) && (
              <Link
                className="button secondary"
                href={`/optical/new?patient=${s.patient.id}&remake=${id}`}
              >
                Create linked remake quote
              </Link>
            )}
          </div>
        }
      />
      <section className="card padded stack">
        <div className="button-group">
          <Badge status={s.order.status} />
          <strong>{money(s.data.totalMinor)} USD</strong>
          <span>Quote valid through {s.data.validUntil}</span>
        </div>
        <p className="notice">
          Final prescription: {rx.kind === "SPECTACLE" ? "spectacle" : "contact lens"} ·{" "}
          {s.prescriptionState.toLowerCase()} · {rx.providerName} · Expires{" "}
          {birthDate(rx.expiresAt)}.{" "}
          <Link href={`/prescriptions/${s.order.prescriptionId}/release`}>
            View final prescription and paper release
          </Link>
          . Prescription release is {s.releaseRecorded ? "recorded" : "still pending"} and remains
          separate from goods delivery.
        </p>
        {s.prescriptionState !== "CURRENT" && (
          <p className="notice">
            This prescription is no longer current. Cancel or return as appropriate and review a new
            current prescription before manufacturing or delivery.
          </p>
        )}
        {s.order.remakeOfId && (
          <p>
            Remake of <Link href={`/optical/${s.order.remakeOfId}`}>original order</Link>. Original
            sale and physical disposition are separate.
          </p>
        )}
        {s.invoice && (
          <p>
            Linked invoice{" "}
            <Link href={`/billing/invoices/${s.invoice.id}`}>{s.invoice.number}</Link> ·{" "}
            {s.invoice.status.toLowerCase()} ·{" "}
            <Link href={`/patients/${s.patient.id}/billing`}>Patient account and credits</Link>
          </p>
        )}
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Product / eye</th>
                <th>Quantity</th>
                <th>Stock / lot</th>
                <th>Quoted fee</th>
                <th>Responsibility</th>
              </tr>
            </thead>
            <tbody>
              {s.data.lines.map((l) => {
                const charge = s.data.invoiceData.lines.find((c) => c.id === l.id)!;
                return (
                  <tr key={l.id}>
                    <td>
                      {l.description}
                      <p>
                        {l.category} · {l.eye}
                      </p>
                    </td>
                    <td>
                      {l.quantity} {String(l.itemSnapshot?.stockUnit ?? "lab / billing units")}
                    </td>
                    <td>
                      {String(l.itemSnapshot?.sku ?? "No clinic stock / manual lab")}
                      <p>
                        {String(l.itemSnapshot?.locationName ?? "")}{" "}
                        {String(l.itemSnapshot?.lotCode ?? "")}
                      </p>
                    </td>
                    <td>
                      {money(charge.unitPriceMinor)} each · {money(charge.amountMinor)}
                    </td>
                    <td>
                      {l.responsibility === "PATIENT" ? "Patient confirmed" : "Insurance pending"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <dl className="details-grid">
          {Object.entries(s.data.selections)
            .filter(([, v]) => v)
            .map(([k, v]) => (
              <div key={k}>
                <dt>
                  {
                    (
                      {
                        frame: "Frame",
                        lensDesign: "Lens design",
                        material: "Material",
                        coating: "Coating",
                        tint: "Tint",
                        pdOD: "OD PD (mm)",
                        pdOS: "OS PD (mm)",
                        heightOD: "OD fitting height (mm)",
                        heightOS: "OS fitting height (mm)",
                        labName: "Manual lab",
                        labInstructions: "Lab instructions",
                      } as Record<string, string>
                    )[k]
                  }
                </dt>
                <dd className="preserve">{v}</dd>
              </div>
            ))}
        </dl>
        <p className="preserve">Responsibility basis: {s.data.invoiceData.responsibilityNote}</p>
        {s.data.notes && <p className="preserve">{s.data.notes}</p>}
        {["ORDERED", "IN_LAB", "READY"].includes(s.order.status) &&
          s.prescriptionState === "CURRENT" && (
            <a className="button secondary no-print" href={`/api/optical/${id}/packet`}>
              Download manual lab packet
            </a>
          )}
      </section>
      {!!s.stocks.length && (
        <section className="card padded stack">
          <h2>Stock availability now</h2>
          {s.stocks.map((stock) => (
            <p key={stock.lineId}>
              {stock.item.sku} · {stock.location.name} · {stock.lot?.code ?? "Unassigned"}:{" "}
              {stock.onHand} on hand · {stock.reserved} reserved total · {stock.bucketAvailable}{" "}
              {stock.item.stockUnit} available in this bucket.{" "}
              <Link href={`/inventory/${stock.item.id}`}>Inventory history</Link>
            </p>
          ))}
        </section>
      )}
      {!["CANCELLED", "RETURNED"].includes(s.order.status) && (
        <section className="card padded stack no-print">
          <h2>Next order step</h2>
          <OpticalActionForm
            key={s.order.version}
            id={id}
            version={s.order.version}
            basisFingerprint={s.basisFingerprint}
            status={s.order.status}
            canAdjust={s.canAdjust}
            stockLines={s.data.lines
              .filter((l) => l.stockId)
              .map((l) => ({ id: l.id, description: l.description }))}
          />
        </section>
      )}
      {!!s.remakes.length && (
        <section className="card padded">
          <h2>Linked remakes</h2>
          {s.remakes.map((r) => (
            <p key={r.id}>
              <Link href={`/optical/${r.id}`}>
                {r.id.slice(-8)} · {r.status.toLowerCase()}
              </Link>
            </p>
          ))}
        </section>
      )}
      <section className="card padded stack">
        <h2>Order and reconciliation history</h2>
        {s.events.map((e) => {
          const effects = (
            e.snapshot as {
              effects: { stockOperationIds: string[]; billingOperationId: string | null };
            }
          ).effects;
          return (
            <details className="subcard padded" key={e.id}>
              <summary>
                {e.kind.toLowerCase().replaceAll("_", " ")} · version {e.version} · {e.actorName} ·{" "}
                {date(e.createdAt, ctx.timezone)}
              </summary>
              <p>
                {e.createdAt.toISOString()} · {e.reference || "No external reference"}
              </p>
              <p className="preserve">{e.reason}</p>
              {effects.billingOperationId && (
                <p>
                  Billing source{" "}
                  {can(ctx, "accounting") ? (
                    <Link
                      href={`/accounting?kind=BILLING_OPERATION&source=${effects.billingOperationId}`}
                    >
                      {effects.billingOperationId}
                    </Link>
                  ) : (
                    <span>{effects.billingOperationId}</span>
                  )}
                </p>
              )}
              {!!effects.stockOperationIds?.length && (
                <p>
                  Physical stock operation IDs: {effects.stockOperationIds.join(", ")}.{" "}
                  {can(ctx, "accounting") && (
                    <Link href={`/accounting?kind=OPTICAL_EVENT&source=${e.id}`}>
                      Review optical cost source
                    </Link>
                  )}
                </p>
              )}
            </details>
          );
        })}
      </section>
    </div>
  );
}

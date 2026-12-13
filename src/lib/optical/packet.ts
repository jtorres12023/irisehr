import { patientLock } from "../billing/service";
import { opticalAccess } from "./service";
import type { Context } from "../auth";
import { audit } from "../auth";
import { inPractice } from "../db";
import { textPdf } from "../pdf";
import { opticalSource } from "./service";
export async function opticalLabPacket(ctx: Context, id: string) {
  return inPractice(ctx.practiceId, async (tx) => {
    await opticalAccess(tx, ctx);
    const identity = await tx.opticalOrder.findFirst({
      where: { practiceId: ctx.practiceId, id },
      select: { patientId: true },
    });
    if (!identity) throw new Error("Optical order not found.");
    await patientLock(tx, ctx, identity.patientId);
    const s = await opticalSource(tx, ctx, id);
    if (
      !["ORDERED", "IN_LAB", "READY"].includes(s.order.status) ||
      s.prescriptionState !== "CURRENT"
    )
      throw new Error(
        "A manual lab packet requires an active issued order and current prescription.",
      );
    const rx = s.data.prescription as {
        id: string;
        kind: string;
        parameters: { OD: Record<string, string>; OS: Record<string, string>; notes: string };
        issuedAt: string;
        expiresAt: string;
        providerName: string;
        issuedSnapshot: {
          patient: { firstName: string; lastName: string; dateOfBirth: string; mrn: string };
        };
      },
      p = rx.issuedSnapshot.patient;
    const rows: [string, string][] = [
      [
        "Manual lab packet",
        "SYNTHETIC DEVELOPMENT RECORD — NOT FOR PATIENT CARE. Not electronically transmitted. Confirm prescription validity before production.",
      ],
      [
        "Order",
        `${s.order.id} | version ${s.order.version} | ${s.order.status} | Generated ${new Date().toISOString()}`,
      ],
      ["Patient", `${p.firstName} ${p.lastName} | DOB ${p.dateOfBirth.slice(0, 10)} | ${p.mrn}`],
      [
        "Final prescription",
        `${rx.kind} | ${rx.id} | ${rx.providerName} | Issued ${rx.issuedAt} | Expires ${rx.expiresAt.slice(0, 10)}`,
      ],
      ...(["OD", "OS"] as const).map((eye): [string, string] => [
        eye,
        Object.entries(rx.parameters[eye])
          .filter(([, v]) => v)
          .map(([k, v]) => `${k}: ${v}`)
          .join(" | "),
      ]),
      ["Prescription instructions", rx.parameters.notes || "None"],
      ...Object.entries(s.data.selections).map(([key, value]): [string, string] => [
        key,
        value || "Not recorded",
      ]),
      ...s.data.lines.map((l): [string, string] => [
        `${l.category} ${l.eye}`,
        `${l.description} | Quantity ${l.quantity} ${l.itemSnapshot?.stockUnit ?? "billing/lab units"} | SKU ${l.itemSnapshot?.sku ?? "manual lab / nonstock"} | Lot ${l.itemSnapshot?.lotCode ?? "unassigned"}`,
      ]),
      [
        "Delivery distinction",
        "This packet does not record final prescription release, stock delivery, payment, or laboratory acceptance.",
      ],
    ];
    const pdf = await textPdf(ctx.practiceName, ctx.address, rows);
    await audit(tx, ctx, "OPTICAL_LAB_PACKET_EXPORTED", "Patient", s.order.patientId, {
      orderId: id,
      version: s.order.version,
    });
    return pdf;
  });
}

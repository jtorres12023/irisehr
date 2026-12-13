import { randomUUID } from "node:crypto";
import type { PrismaClient, Role } from "@prisma/client";
import { problemFixture } from "./problem-fixture";
import { issuePrescription } from "../../src/lib/services";
import { saveInventory } from "../../src/lib/inventory/service";
import { saveBillingService, createFeeSchedule, setFeeRate } from "../../src/lib/billing/service";
import { todayKey } from "../../src/lib/format";
export async function opticalFixture(owner: PrismaClient, quantity = "5") {
  const f = await problemFixture(owner),
    ctx = { ...f.doctor, roles: ["ADMIN", "OPTOMETRIST"] as Role[] };
  await owner.membership.update({
    where: { userId_practiceId: { userId: ctx.userId, practiceId: ctx.practiceId } },
    data: { roles: ctx.roles },
  });
  const location = await owner.location.create({
    data: { practiceId: ctx.practiceId, name: "Synthetic optical stock", address: "Synthetic" },
  });
  const item = await saveInventory(ctx, {
    kind: "ITEM",
    version: 0,
    operationKey: randomUUID(),
    reason: "Synthetic optical catalog",
    item: {
      sku: "FRAME-1",
      name: "Synthetic frame",
      category: "FRAMES",
      stockUnit: "frame",
      manufacturer: "Synthetic",
      model: "Demo",
      variant: "Black 52-18-140",
      notes: "",
      active: true,
    },
  });
  const stock = await saveInventory(ctx, {
    kind: "LOCATION",
    itemId: item.id,
    itemVersion: 1,
    locationId: location.id,
    operationKey: randomUUID(),
    reason: "Synthetic stock tracking",
  });
  await saveInventory(ctx, {
    kind: "OPENING",
    itemId: item.id,
    itemVersion: 1,
    stockId: stock.id,
    stockVersion: 1,
    quantity,
    effectiveOn: todayKey(ctx.timezone),
    reviewed: true,
    operationKey: randomUUID(),
    reason: "Synthetic opening stock",
  });
  const schedule = await createFeeSchedule(ctx, { name: "Synthetic optical pricing" }),
    services = [];
  for (const [code, name, amount] of [
    ["FRAME", "Optical frame", "100.00"],
    ["LENS", "Lab lens", "50.00"],
    ["WARRANTY", "Reviewed warranty remake", "0.00"],
  ]) {
    const service = await saveBillingService(ctx, {
      version: 0,
      code,
      name,
      procedureCode: "",
      active: true,
    });
    const current = await owner.billingFeeSchedule.findUniqueOrThrow({
      where: { id: schedule.id },
    });
    await setFeeRate(ctx, {
      scheduleId: schedule.id,
      serviceId: service.id,
      version: current.version,
      effectiveFrom: "2020-01-01",
      amount,
    });
    services.push(service.id);
  }
  const eye = {
    sphere: "-1.00",
    cylinder: "",
    axis: "",
    add: "",
    brand: "",
    baseCurve: "",
    diameter: "",
  };
  const rx = await issuePrescription(ctx, {
    patientId: f.patientId,
    kind: "SPECTACLE",
    expiresAt: "2030-01-01",
    medicalReason: "",
    parameters: { OD: eye, OS: eye, notes: "Final spectacle instructions" },
  });
  const input = {
    id: "",
    version: 0,
    patientId: f.patientId,
    prescriptionId: rx.id,
    feeScheduleId: schedule.id,
    validUntil: "2030-01-01",
    responsibilityNote: "Patient requested optical order at reviewed quoted price",
    notes: "Synthetic quote only",
    selections: {
      frame: "Black 52-18-140",
      lensDesign: "Single vision",
      material: "Polycarbonate",
      coating: "AR",
      tint: "Clear",
      pdOD: "31.5",
      pdOS: "31.5",
      heightOD: "",
      heightOS: "",
      labName: "Synthetic manual lab",
      labInstructions: "Review selected prescription and measured PD",
    },
    lines: [
      {
        id: randomUUID(),
        category: "FRAME",
        description: "Black frame 52-18-140",
        eye: "NA",
        serviceId: services[0],
        quantity: 1,
        stockId: stock.id,
        lotId: "",
        responsibility: "PATIENT",
      },
      {
        id: randomUUID(),
        category: "LENS",
        description: "Single vision lab lens",
        eye: "OU",
        serviceId: services[1],
        quantity: 2,
        stockId: "",
        lotId: "",
        responsibility: "PATIENT",
      },
    ],
    remakeOfId: "",
    remakeVersion: 0,
    operationKey: randomUUID(),
    reason: "Synthetic reviewed optical quote",
    reviewed: true,
  };
  return {
    ...f,
    doctor: ctx,
    ctx,
    itemId: item.id,
    stockId: stock.id,
    locationId: location.id,
    prescriptionId: rx.id,
    scheduleId: schedule.id,
    services,
    input,
  };
}

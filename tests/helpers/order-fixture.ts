import { randomUUID } from "node:crypto";
import type { PrismaClient, Role } from "@prisma/client";
import { problemFixture } from "./problem-fixture";
import { saveOrderCatalog } from "../../src/lib/orders/service";
export async function orderFixture(owner: PrismaClient) {
  const f = await problemFixture(owner),
    doctor = { ...f.doctor, roles: ["OPTOMETRIST", "ADMIN"] as Role[] };
  await owner.membership.update({
    where: { userId_practiceId: { userId: doctor.userId, practiceId: doctor.practiceId } },
    data: { roles: doctor.roles },
  });
  const review = () => ({
    operationKey: randomUUID(),
    reason: "Synthetic reviewed order evidence",
    reviewed: true,
  });
  const catalogInput = {
    catalogId: "",
    version: 0,
    code: "SYNTH-TEST",
    name: "Synthetic visual field",
    kind: "INTERNAL_TEST",
    instructions: "Synthetic catalog instructions",
    active: true,
    ...review(),
  };
  const catalog = await saveOrderCatalog(doctor, catalogInput);
  const e = await owner.encounter.findUniqueOrThrow({ where: { id: f.encounterId } });
  const input = {
    patientId: f.patientId,
    encounterId: e.id,
    encounterVersion: e.version,
    catalogVersionId: catalog.id,
    eye: "OU",
    priority: "ROUTINE",
    indication: "Synthetic clinician test indication",
    instructions: "Preserve this original instruction",
    destination: "",
    expectedOn: "",
    ...review(),
  };
  return { ...f, doctor, catalogId: catalog.id, catalogInput, input, review };
}

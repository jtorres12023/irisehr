import type { PrismaClient } from "@prisma/client";
import { orderFixture } from "./order-fixture";
import { saveOrderCatalog } from "../../src/lib/orders/service";
export async function referralFixture(owner: PrismaClient) {
  const f = await orderFixture(owner),
    catalog = await saveOrderCatalog(f.doctor, {
      ...f.catalogInput,
      code: "SYNTH-REF",
      name: "Synthetic outside consultation",
      kind: "REFERRAL",
      ...f.review(),
    });
  return {
    ...f,
    referralCatalogId: catalog.id,
    referralInput: {
      ...f.input,
      catalogVersionId: catalog.id,
      destination: {
        name: "Synthetic specialist clinic",
        specialty: "Synthetic specialty",
        address: "Synthetic address",
        phone: "555-0100",
        fax: "555-0199",
      },
      requestedRecords: "Return consultation findings and recommendations",
      ...f.review(),
    },
  };
}

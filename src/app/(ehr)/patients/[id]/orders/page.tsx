import Link from "next/link";
import { context, can } from "@/lib/auth";
import { clinicalOrderWorkspace } from "@/lib/orders/service";
import { ClinicalOrders } from "@/components/clinical-orders";
import { PageHeading, NoAccess } from "@/components/ui";
import { birthDate } from "@/lib/format";
export default async function OrdersPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const ctx = await context();
  if (!can(ctx, "readChart")) return <NoAccess />;
  const { id } = await params,
    w = await clinicalOrderWorkspace(ctx, id, await searchParams);
  return (
    <>
      <PageHeading
        eyebrow="Orders & results"
        title={`${w.patient.firstName} ${w.patient.lastName}`}
        description={`${w.patient.mrn} · DOB ${birthDate(w.patient.dateOfBirth)}`}
        action={
          <Link className="button secondary" href={`/patients/${id}`}>
            Patient chart
          </Link>
        }
      />
      <ClinicalOrders
        key={`${w.selected?.order.id ?? "new"}:${w.selected?.order.version ?? 0}`}
        w={w}
      />
    </>
  );
}

import { notFound } from "next/navigation";
import { context, can } from "@/lib/auth";
import { encounterChart } from "@/lib/queries";
import { SignedChart, type SignedSnapshot } from "@/components/signed-chart";
import { PrintButton } from "@/components/forms";
import { NoAccess } from "@/components/ui";
export default async function PrintEncounter({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await context();
  if (!can(ctx, "readChart")) return <NoAccess />;
  const data = await encounterChart(ctx, (await params).id);
  if (!data || data.encounter.status !== "SIGNED" || !data.encounter.signedSnapshot) notFound();
  return (
    <div className="print-workspace stack">
      <div className="no-print button-group">
        <PrintButton />
        <a className="button secondary" href={`/api/encounters/${data.encounter.id}/pdf`}>
          Download preserved original PDF
        </a>
      </div>
      <SignedChart snapshot={data.encounter.signedSnapshot as unknown as SignedSnapshot} />
      {data.encounter.addenda.map((a) => (
        <section className="card padded" key={a.id}>
          <h3>Addendum · {a.authorName}</h3>
          <small>{a.createdAt.toISOString()}</small>
          <p className="preserve">{a.text}</p>
        </section>
      ))}
    </div>
  );
}

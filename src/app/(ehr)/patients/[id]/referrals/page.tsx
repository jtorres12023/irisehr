import Link from "next/link";
import { context, can } from "@/lib/auth";
import { referralWorkspace } from "@/lib/referrals/service";
import { Referrals } from "@/components/referrals";
import { PageHeading, NoAccess } from "@/components/ui";
import { birthDate } from "@/lib/format";
export default async function ReferralPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const ctx = await context();
  if (!can(ctx, "readChart")) return <NoAccess />;
  const { id } = await params,
    w = await referralWorkspace(ctx, id, await searchParams);
  return (
    <>
      <PageHeading
        eyebrow="Referrals & outside records"
        title={`${w.patient.firstName} ${w.patient.lastName}`}
        description={`${w.patient.mrn} · DOB ${birthDate(w.patient.dateOfBirth)}`}
        action={
          <Link className="button secondary" href={`/patients/${id}`}>
            Patient chart
          </Link>
        }
      />
      <Referrals
        key={`${w.selected?.referral.id ?? "new"}:${w.selected?.version ?? 0}:${w.selected?.source.order.version ?? 0}:${w.selected?.follow.version ?? 0}`}
        w={w}
      />
    </>
  );
}

import { notFound } from "next/navigation";
import { context, can } from "@/lib/auth";
import { recallWorkspace } from "@/lib/recalls/service";
import { scheduleOptions } from "@/lib/scheduling/service";
import { PageHeading, NoAccess } from "@/components/ui";
import { RecallPatient } from "@/components/recall-patient";
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ entry?: string }>;
}) {
  const ctx = await context();
  if (!can(ctx, "readSchedule")) return <NoAccess />;
  const { id } = await params,
    q = await searchParams,
    w = await recallWorkspace(ctx, id, typeof q.entry === "string" ? q.entry : undefined).catch(
      (e) => {
        if (
          e instanceof Error &&
          ["Patient not found.", "Recall or waitlist entry unavailable."].includes(e.message)
        )
          notFound();
        throw e;
      },
    );
  return (
    <>
      <PageHeading
        eyebrow="Recall & waitlist"
        title={`${w.patient.firstName} ${w.patient.lastName}`}
        description={`${w.patient.mrn} · Clinic timezone: ${ctx.timezone}`}
      />
      <RecallPatient
        w={w}
        options={await scheduleOptions(ctx)}
        canManage={can(ctx, "schedule")}
        canPublish={can(ctx, "sign")}
      />
    </>
  );
}

import { notFound } from "next/navigation";
import { context, can } from "@/lib/auth";
import { conversationWorkspace } from "@/lib/clinical-messaging/service";
import { ClinicalMessageStaff } from "@/components/clinical-message-staff";
import { PageHeading, NoAccess } from "@/components/ui";
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ conversation?: string }>;
}) {
  const ctx = await context();
  if (!can(ctx, "clinicalMessaging")) return <NoAccess />;
  const { id } = await params,
    q = await searchParams,
    w = await conversationWorkspace(
      ctx,
      id,
      typeof q.conversation === "string" ? q.conversation : undefined,
    ).catch((e) => {
      if (
        e instanceof Error &&
        ["Conversation unavailable.", "Patient not found."].includes(e.message)
      )
        notFound();
      throw e;
    });
  return (
    <>
      <PageHeading
        eyebrow="Clinical conversations"
        title={`${w.patient.firstName} ${w.patient.lastName}`}
        description={`${w.patient.mrn} · Patient replies and private clinical coordination`}
      />
      <ClinicalMessageStaff w={w} canReply={can(ctx, "clinicalReply")} />
    </>
  );
}

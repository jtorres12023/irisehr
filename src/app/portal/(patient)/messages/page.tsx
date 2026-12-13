import { notFound } from "next/navigation";
import { portalContext } from "@/lib/portal/auth";
import { patientConversations } from "@/lib/clinical-messaging/service";
import { ClinicalMessagePatient } from "@/components/clinical-message-patient";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ conversation?: string }>;
}) {
  const ctx = await portalContext(),
    q = await searchParams,
    w = await patientConversations(
      ctx,
      typeof q.conversation === "string" ? q.conversation : undefined,
    ).catch((e) => {
      if (e instanceof Error && e.message === "Conversation unavailable.") notFound();
      throw e;
    });
  return <ClinicalMessagePatient w={w} />;
}

import { notFound } from "next/navigation";
import { portalContext } from "@/lib/portal/auth";
import { portalIntakeWorkspace } from "@/lib/intake/service";
import { IntakePortal } from "@/components/intake-portal";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string; correct?: string; submitted?: string }>;
}) {
  const ctx = await portalContext(),
    q = await searchParams,
    w = await portalIntakeWorkspace(ctx),
    kind = q.kind === "CONTACT" ? "CONTACT" : "HISTORY";
  if (
    q.correct &&
    !w.submissions.some((s) => s.id === q.correct && s.kind === kind && s.status !== "SUPERSEDED")
  )
    notFound();
  return (
    <IntakePortal
      key={`${kind}:${q.correct ?? "new"}:${w.submissions[0]?.id ?? "empty"}`}
      w={w}
      kind={kind}
      correctionId={q.correct}
      submittedId={q.submitted}
    />
  );
}

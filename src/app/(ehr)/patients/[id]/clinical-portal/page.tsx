import { notFound } from "next/navigation";
import { context, can } from "@/lib/auth";
import { clinicalWorkspace, publicationPreview } from "@/lib/clinical-portal/service";
import { ClinicalPortalStaff } from "@/components/clinical-portal-staff";
import { PageHeading, NoAccess } from "@/components/ui";
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ kind?: string; source?: string }>;
}) {
  const ctx = await context();
  if (!can(ctx, "readChart")) return <NoAccess />;
  const { id } = await params,
    q = await searchParams,
    w = await clinicalWorkspace(ctx, id).catch((e) => {
      if (e instanceof Error && e.message === "Patient not found.") notFound();
      throw e;
    });
  let preview = null,
    error = "";
  if (q.source && (q.kind === "VISIT_SUMMARY" || q.kind === "PRESCRIPTION")) {
    try {
      preview = await publicationPreview(ctx, id, q.kind, q.source);
    } catch (e) {
      error = e instanceof Error ? e.message : "Source unavailable.";
    }
  }
  return (
    <>
      <PageHeading
        eyebrow="Clinical portal publication & consent"
        title={`${w.patient.firstName} ${w.patient.lastName}`}
        description={`${w.patient.mrn} · Explicit clinician release and versioned patient decisions`}
      />
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      <ClinicalPortalStaff w={w} preview={preview} canPublish={can(ctx, "sign")} />
    </>
  );
}

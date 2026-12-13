import { portalContext } from "@/lib/portal/auth";
import { portalClinicalWorkspace, responseBasis } from "@/lib/clinical-portal/service";
import { ClinicalPortalPatient } from "@/components/clinical-portal-patient";
export default async function Page() {
  const ctx = await portalContext(),
    w = await portalClinicalWorkspace(ctx),
    bases: Record<string, string> = {};
  for (const f of w.forms) {
    const prior = w.responses.filter((r) => r.formId === f.formId).at(-1);
    bases[`${f.id}:respond`] = responseBasis(f, prior);
  }
  for (const r of w.responses)
    if (
      r.decision === "ACCEPT" &&
      !w.responses.some((n) => n.formId === r.formId && n.version > r.version)
    )
      bases[`${r.formVersionId}:withdraw`] = responseBasis(r.formSnapshot, r);
  return <ClinicalPortalPatient w={w} bases={bases} />;
}

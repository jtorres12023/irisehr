import { portalContext } from "@/lib/portal/auth";
import { portalWorkspace } from "@/lib/portal/service";
import { PatientPortal } from "@/components/patient-portal";
export default async function Page() {
  const ctx = await portalContext();
  return <PatientPortal initial={await portalWorkspace(ctx)} />;
}

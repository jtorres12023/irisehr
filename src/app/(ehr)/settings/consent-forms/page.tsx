import Link from "next/link";
import { context, can } from "@/lib/auth";
import { consentForms } from "@/lib/clinical-portal/service";
import { ClinicalConsentForms } from "@/components/clinical-consent-forms";
import { PageHeading, NoAccess } from "@/components/ui";
export default async function Page() {
  const ctx = await context();
  if (!can(ctx, "settings")) return <NoAccess />;
  const rows = await consentForms(ctx);
  return (
    <>
      <PageHeading
        title="Clinical consent forms"
        eyebrow="Practice administration"
        description="Versioned clinic-authored text and patient response evidence."
        action={
          <Link className="button secondary" href="/settings">
            Back to settings
          </Link>
        }
      />
      <ClinicalConsentForms rows={rows} />
    </>
  );
}

import Link from "next/link";
import { context, can } from "@/lib/auth";
import { messagingSettings } from "@/lib/clinical-messaging/service";
import { ClinicalMessageSettings } from "@/components/clinical-message-settings";
import { PageHeading, NoAccess } from "@/components/ui";
export default async function Page() {
  const ctx = await context();
  if (!can(ctx, "settings")) return <NoAccess />;
  return (
    <>
      <PageHeading
        title="Clinical messaging settings"
        eyebrow="Practice administration"
        description="Versioned availability, response expectations and urgent-use guidance."
        action={
          <Link className="button secondary" href="/settings">
            Back to settings
          </Link>
        }
      />
      <ClinicalMessageSettings rows={await messagingSettings(ctx)} />
    </>
  );
}

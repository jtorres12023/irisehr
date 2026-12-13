import { ActionForm, Field } from "@/components/forms";
import { portalActivateAction } from "@/app/portal-actions";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const token = (await searchParams).token || "";
  return (
    <section className="card padded portal-auth">
      <h1>Activate patient portal</h1>
      <p>
        Your practice-issued link is single-use and expires after 24 hours. Choose a password with
        at least 12 characters.
      </p>
      <ActionForm action={portalActivateAction} label="Activate portal access" className="stack">
        <input type="hidden" name="token" value={token} />
        <Field label="New portal password">
          <input
            name="password"
            type="password"
            required
            minLength={12}
            maxLength={128}
            autoComplete="new-password"
          />
        </Field>
        <Field label="Confirm portal password">
          <input
            name="confirmPassword"
            type="password"
            required
            minLength={12}
            maxLength={128}
            autoComplete="new-password"
          />
        </Field>
      </ActionForm>
    </section>
  );
}

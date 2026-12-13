import Link from "next/link";
import { ActionForm, Field } from "@/components/forms";
import { portalLoginAction } from "@/app/portal-actions";
export default function Page() {
  return (
    <section className="card padded portal-auth">
      <h1>Patient sign-in</h1>
      <p>
        Use the portal access ID provided by your practice. Staff accounts use a separate sign-in.
      </p>
      <ActionForm action={portalLoginAction} label="Sign in to patient portal" className="stack">
        <Field label="Portal access ID">
          <input name="loginId" required maxLength={100} autoComplete="username" />
        </Field>
        <Field label="Portal password">
          <input
            name="password"
            type="password"
            required
            maxLength={128}
            autoComplete="current-password"
          />
        </Field>
      </ActionForm>
      <p>
        Contact the practice to activate, reset, or verify access. Direct adult access only;
        dependent/proxy access is not available in this prototype.
      </p>
      <Link href="/login">Practice staff sign-in</Link>
    </section>
  );
}

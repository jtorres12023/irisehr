import Link from "next/link";
import { Eye, ShieldCheck } from "lucide-react";
import { ActionForm, Field } from "@/components/forms";
import { loginAction } from "@/app/actions";
export default function LoginPage() {
  return (
    <main className="login-page">
      <section className="login-story">
        <div className="brand">
          <span className="brand-icon">
            <Eye />
          </span>
          <span>iris.</span>
        </div>
        <div>
          <span className="eyebrow">MADE FOR OPTOMETRY</span>
          <h1>
            More time
            <br />
            for the person
            <br />
            behind the chart.
          </h1>
          <p>A focused workspace for a clearer day in practice.</p>
        </div>
        <small>Independent care. Thoughtfully connected.</small>
      </section>
      <section className="login-panel">
        <div className="login-form">
          <div className="eyebrow">YOUR CLINICAL WORKSPACE</div>
          <h1>Welcome back.</h1>
          <p>Sign in to your practice.</p>
          <ActionForm action={loginAction} label="Sign in" className="stack">
            <Field label="Email address">
              <input
                name="email"
                type="email"
                autoComplete="username"
                required
                placeholder="you@practice.com"
              />
            </Field>
            <Field label="Password">
              <input name="password" type="password" autoComplete="current-password" required />
            </Field>
          </ActionForm>
          <Link href="/portal/login">Patient portal sign-in</Link>
          <div className="notice login-note">
            <ShieldCheck size={20} />
            <span>
              <strong>Synthetic development preview</strong>
              <br />
              Use the demo credentials supplied for this environment. Do not enter real patient
              information.
            </span>
          </div>
        </div>
      </section>
    </main>
  );
}

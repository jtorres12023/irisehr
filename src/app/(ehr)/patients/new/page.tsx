import Link from "next/link";
import { context, can } from "@/lib/auth";
import { PageHeading } from "@/components/ui";
import { ActionForm, Field } from "@/components/forms";
import { patientAction } from "@/app/actions";
export default async function NewPatient() {
  const ctx = await context();
  return (
    <>
      <PageHeading
        eyebrow="PATIENT REGISTRATION"
        title="Start with the essentials."
        description="Create a patient record. Possible duplicates are checked before saving."
        action={
          <Link href="/patients" className="button secondary">
            Back to patients
          </Link>
        }
      />
      <section className="card padded narrow">
        <ActionForm action={patientAction} label="Create patient record" className="stack">
          <h2>Patient details</h2>
          <div className="form-grid">
            <Field label="First name">
              <input name="firstName" required maxLength={100} />
            </Field>
            <Field label="Last name">
              <input name="lastName" required maxLength={100} />
            </Field>
            <Field label="Date of birth">
              <input name="dateOfBirth" type="date" required />
            </Field>
            <Field label="Phone">
              <input name="phone" type="tel" />
            </Field>
            <Field label="Email">
              <input name="email" type="email" />
            </Field>
            <Field label="Parent / guardian">
              <input name="guardian" />
            </Field>
          </div>
          <Field
            label="Insurance note (optional)"
            hint="Add structured medical and vision coverage through Manage insurance after creating the record."
          >
            <input name="insurance" placeholder="Unverified intake note" />
          </Field>
          {can(ctx, "chart") ? (
            <>
              <h2>Clinical history</h2>
              <div className="form-grid">
                <Field label="Allergies">
                  <textarea name="allergies" defaultValue="Unknown — not reviewed" />
                </Field>
                <Field label="Medications">
                  <textarea name="medications" defaultValue="Not reviewed" />
                </Field>
                <Field label="Medical history">
                  <textarea name="medicalHistory" />
                </Field>
                <Field label="Ocular history">
                  <textarea name="ocularHistory" />
                </Field>
              </div>
            </>
          ) : (
            <>
              <input type="hidden" name="allergies" value="Unknown — not reviewed" />
              <input type="hidden" name="medications" value="Not reviewed" />
              <input type="hidden" name="medicalHistory" value="" />
              <input type="hidden" name="ocularHistory" value="" />
            </>
          )}
          <label className="check">
            <input type="checkbox" name="allowDuplicate" /> I reviewed a possible duplicate and
            confirm this is a separate patient.
          </label>
        </ActionForm>
      </section>
    </>
  );
}

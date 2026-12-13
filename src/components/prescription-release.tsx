"use client";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { recordReleaseAction } from "@/app/actions";
import { Field } from "./forms";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
export function PrescriptionReleaseForm({
  id,
  basisFingerprint,
}: {
  id: string;
  basisFingerprint: string;
}) {
  const router = useRouter(),
    retry = useRef({ payload: "", key: "" });
  const [basis] = useState(basisFingerprint),
    [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [dirty, setDirty] = useState(false),
    [reviewed, setReviewed] = useState(false),
    [refreshing, start] = useTransition();
  useUnsavedPatientChanges(dirty);
  return (
    <form
      className="stack"
      onChange={(e) => {
        setDirty(true);
        if (!(e.target instanceof HTMLInputElement && e.target.name === "reviewed"))
          setReviewed(false);
      }}
      onSubmit={async (e) => {
        e.preventDefault();
        if (pending || refreshing) return;
        const fd = new FormData(e.currentTarget),
          payload = {
            prescriptionId: id,
            basisFingerprint: basis,
            outcome: String(fd.get("outcome")),
            acknowledgment: String(fd.get("acknowledgment")),
            reviewed: fd.get("reviewed") === "on",
          },
          serialized = JSON.stringify(payload);
        if (retry.current.payload !== serialized)
          retry.current = { payload: serialized, key: crypto.randomUUID() };
        setPending(true);
        setError("");
        try {
          const result = await recordReleaseAction({ ...payload, operationKey: retry.current.key });
          if (result.error) setError(result.error);
          else {
            setDirty(false);
            start(() => router.refresh());
          }
        } catch {
          setError("Unable to confirm release. Retry unchanged to safely check its result.");
        } finally {
          setPending(false);
        }
      }}
    >
      <fieldset disabled={pending || refreshing} className="stack">
        <Field label="Outcome">
          <select name="outcome">
            <option value="ACKNOWLEDGED">Signed acknowledgment obtained</option>
            <option value="REFUSED">Patient declined to sign</option>
          </select>
        </Field>
        <Field
          label="Acknowledgment reference or refusal details"
          hint="Record the retained signed scan/document reference or the details of refusal. This entry is attributed to you."
        >
          <textarea name="acknowledgment" required minLength={3} maxLength={2000} rows={4} />
        </Field>
        <label className="check">
          <input
            name="reviewed"
            type="checkbox"
            required
            checked={reviewed}
            onChange={(e) => setReviewed(e.target.checked)}
          />{" "}
          I delivered this prescription and retained the acknowledgment or documented refusal.
        </label>
        {error && (
          <p role="alert" className="notice">
            {error}
          </p>
        )}
        <button className="button primary" type="submit">
          {pending || refreshing ? "Recording…" : "Record paper release"}
        </button>
      </fieldset>
    </form>
  );
}

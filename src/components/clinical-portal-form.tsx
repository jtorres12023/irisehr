"use client";
import { useRef, useState, useTransition, type ReactNode, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { clinicalPortalAction } from "@/app/clinical-portal-actions";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
export function ClinicalPortalForm({
  mode,
  payload,
  children,
  submit,
  confirmation,
  preview,
}: {
  mode: Parameters<typeof clinicalPortalAction>[0];
  payload: (fd: FormData) => Record<string, unknown>;
  children: ReactNode;
  submit: string;
  confirmation: string;
  preview?: (d: Record<string, unknown>) => ReactNode;
}) {
  const [dirty, setDirty] = useState(false),
    [confirmed, setConfirmed] = useState(false),
    [pending, setPending] = useState(false),
    [refreshing, startRefresh] = useTransition(),
    [error, setError] = useState(""),
    [saved, setSaved] = useState(false),
    [approved, setApproved] = useState<Record<string, unknown> | null>(null),
    retry = useRef({ payload: "", key: "" }),
    router = useRouter();
  useUnsavedPatientChanges(dirty);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending || refreshing) return;
    setError("");
    setSaved(false);
    const raw = payload(new FormData(e.currentTarget));
    if (preview && !approved) {
      setApproved(raw);
      setConfirmed(false);
      return;
    }
    const d = {
        ...raw,
        ...(mode === "RESPOND" ? { selfAttested: confirmed } : { reviewed: confirmed }),
      },
      key = JSON.stringify(d);
    if (key !== retry.current.payload) retry.current = { payload: key, key: crypto.randomUUID() };
    setPending(true);
    try {
      const r = await clinicalPortalAction(mode, { ...d, operationKey: retry.current.key });
      if (r.error) setError(r.error);
      else {
        setDirty(false);
        setSaved(true);
        setConfirmed(false);
        setApproved(null);
        startRefresh(() => router.refresh());
      }
    } catch {
      setError("Unable to confirm save. Retry unchanged to check its result.");
    } finally {
      setPending(false);
    }
  }
  return (
    <form
      className="stack"
      onSubmit={save}
      onChange={(e) => {
        setDirty(true);
        setSaved(false);
        if (!(e.target instanceof HTMLInputElement && e.target.name === "confirmation")) {
          setConfirmed(false);
          setApproved(null);
        }
      }}
    >
      <fieldset className="stack" disabled={pending || refreshing}>
        {children}
        {preview && approved && (
          <section className="card padded stack" aria-label="Patient-facing preview">
            <h3>Patient-facing preview</h3>
            {preview(approved)}
            <p className="muted">
              The published PDF contains these approved fields. Private chart notes and publication
              reasons are excluded.
            </p>
          </section>
        )}
        {(!preview || approved) && (
          <label className="check">
            <input
              name="confirmation"
              type="checkbox"
              required
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            {confirmation}
          </label>
        )}
        <button className="button primary" type="submit">
          {pending || refreshing
            ? "Saving…"
            : preview && !approved
              ? "Preview patient copy"
              : submit}
        </button>
      </fieldset>
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      {saved && (
        <p className="notice" role="status">
          Saved. The updated record is shown below.
        </p>
      )}
    </form>
  );
}

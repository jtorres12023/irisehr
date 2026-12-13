"use client";
import { useRef, useState, useTransition, type ReactNode, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { clinicalOrderAction } from "@/app/clinical-order-actions";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
export function ClinicalOrderForm({
  kind,
  payload,
  children,
  submit,
  onSuccess,
}: {
  kind: Parameters<typeof clinicalOrderAction>[0];
  payload: (fd: FormData) => Record<string, unknown>;
  children?: ReactNode;
  submit: string;
  onSuccess?: (id: string) => void;
}) {
  const [dirty, setDirty] = useState(false),
    [reviewed, setReviewed] = useState(false),
    [pending, setPending] = useState(false),
    [refreshing, startRefresh] = useTransition(),
    [error, setError] = useState("");
  const retry = useRef({ payload: "", key: "" }),
    router = useRouter();
  useUnsavedPatientChanges(dirty);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending || refreshing) return;
    const fd = new FormData(e.currentTarget),
      d = {
        ...payload(fd),
        reason: String(fd.get("reason") ?? ""),
        reviewed: fd.get("reviewed") === "on",
      },
      serialized = JSON.stringify(d);
    if (retry.current.payload !== serialized)
      retry.current = { payload: serialized, key: crypto.randomUUID() };
    setPending(true);
    setError("");
    try {
      const r = await clinicalOrderAction(kind, { ...d, operationKey: retry.current.key });
      if (r.error) setError(r.error);
      else {
        setDirty(false);
        startRefresh(() => {
          if (r.id) onSuccess?.(r.id);
          router.refresh();
        });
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
        if (!(e.target instanceof HTMLInputElement && e.target.name === "reviewed"))
          setReviewed(false);
      }}
    >
      <fieldset className="stack" disabled={pending || refreshing}>
        {children}
        <label>
          Reason for this record
          <textarea name="reason" required minLength={3} maxLength={500} />
        </label>
        <label className="check">
          <input
            name="reviewed"
            type="checkbox"
            required
            checked={reviewed}
            onChange={(e) => setReviewed(e.target.checked)}
          />
          I reviewed the patient, order context, source evidence and this action.
        </label>
        <button className="button primary" type="submit">
          {pending || refreshing ? "Saving…" : submit}
        </button>
      </fieldset>
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

"use client";
import { useRef, useState, useTransition, type ReactNode, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { intakeAction } from "@/app/intake-actions";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
export function IntakeForm({
  mode,
  payload,
  children,
  submit,
  onSuccess,
}: {
  mode: "PATIENT" | "STAFF";
  payload: (fd: FormData) => Record<string, unknown>;
  children: ReactNode;
  submit: string;
  onSuccess?: (id: string) => void;
}) {
  const [dirty, setDirty] = useState(false),
    [confirmed, setConfirmed] = useState(false),
    [pending, setPending] = useState(false),
    [refreshing, startRefresh] = useTransition(),
    [error, setError] = useState("");
  const retry = useRef({ payload: "", key: "" }),
    router = useRouter();
  useUnsavedPatientChanges(dirty);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending || refreshing) return;
    setError("");
    const fd = new FormData(e.currentTarget),
      d = {
        ...payload(fd),
        ...(mode === "PATIENT" ? { selfAttested: confirmed } : { reviewed: confirmed }),
      },
      key = JSON.stringify(d);
    if (key !== retry.current.payload) retry.current = { payload: key, key: crypto.randomUUID() };
    setPending(true);
    try {
      const r = await intakeAction(mode, { ...d, operationKey: retry.current.key });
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
        if (!(e.target instanceof HTMLInputElement && e.target.name === "confirmation"))
          setConfirmed(false);
      }}
    >
      <fieldset className="stack" disabled={pending || refreshing}>
        {children}
        <label className="check">
          <input
            name="confirmation"
            type="checkbox"
            required
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
          {mode === "PATIENT"
            ? "I am the adult patient and am submitting these responses for myself."
            : "I reviewed the original submission, current chart values and this field decision."}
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

"use client";
import { useEffect, useRef, useState, useTransition, type ReactNode, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { recallAction } from "@/app/recall-actions";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
export function RecallForm({
  mode,
  payload,
  children,
  submit,
  reviewToken,
  target,
  confirmation = "I reviewed the current entry and this scheduling action.",
}: {
  mode: Parameters<typeof recallAction>[0];
  payload: (fd: FormData) => Record<string, unknown>;
  children: ReactNode;
  submit: string;
  reviewToken: string;
  target?: string;
  confirmation?: string;
}) {
  const [dirty, setDirty] = useState(false),
    [confirmed, setConfirmed] = useState(""),
    [pending, setPending] = useState(false),
    [refreshing, startRefresh] = useTransition(),
    [error, setError] = useState(""),
    [saved, setSaved] = useState(false),
    retry = useRef({ data: "", key: "" }),
    router = useRouter();
  useUnsavedPatientChanges(dirty);
  useEffect(() => {
    setConfirmed("");
  }, [reviewToken]);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending || refreshing) return;
    const form = e.currentTarget,
      d = {
        ...payload(new FormData(form)),
        reviewed: confirmed === reviewToken,
        ...(mode === "BOOK" ? { patientConfirmed: confirmed === reviewToken } : {}),
      },
      data = JSON.stringify(d);
    if (data !== retry.current.data) retry.current = { data, key: crypto.randomUUID() };
    setError("");
    setPending(true);
    try {
      const r = await recallAction(mode, { ...d, operationKey: retry.current.key });
      if (r.error) setError(r.error);
      else {
        setDirty(false);
        setConfirmed("");
        setSaved(true);
        const reason = form.elements.namedItem("reason");
        if (reason instanceof HTMLTextAreaElement || reason instanceof HTMLInputElement)
          reason.value = "";
        startRefresh(() => {
          if (target && r.id) router.push(`${target}?entry=${r.id}`);
          else router.refresh();
        });
      }
    } catch {
      setError("Unable to confirm save. Retry unchanged to check its original result.");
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
        if (!(e.target instanceof HTMLInputElement && e.target.name === "confirmation"))
          setConfirmed("");
      }}
    >
      <fieldset className="stack" disabled={pending || refreshing}>
        {children}
        <label className="check">
          <input
            name="confirmation"
            type="checkbox"
            required
            checked={confirmed === reviewToken}
            onChange={(e) => setConfirmed(e.target.checked ? reviewToken : "")}
          />
          {confirmation}
        </label>
        <button type="submit" className="button primary">
          {pending || refreshing ? "Saving…" : submit}
        </button>
      </fieldset>
      <button
        type="button"
        className="button secondary"
        disabled={pending || refreshing}
        onClick={() => {
          setError("");
          startRefresh(() => router.refresh());
        }}
      >
        Refresh evidence (keep draft)
      </button>
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      {saved && (
        <p className="notice" role="status">
          Saved. Review the updated history below.
        </p>
      )}
    </form>
  );
}

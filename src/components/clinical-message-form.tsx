"use client";
import { useState, useRef, useEffect, useTransition, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { clinicalMessagingAction } from "@/app/clinical-messaging-actions";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
export function ClinicalMessageForm({
  mode,
  payload,
  children,
  submit,
  confirmation,
  previewReply = false,
  newConversation = false,
  reviewToken = "policy",
  unavailable = false,
}: {
  mode: Parameters<typeof clinicalMessagingAction>[0];
  payload: (f: FormData) => Record<string, unknown>;
  children: ReactNode;
  submit: string;
  confirmation: string;
  previewReply?: boolean;
  newConversation?: boolean;
  reviewToken?: string;
  unavailable?: boolean;
}) {
  const [dirty, setDirty] = useState(false),
    [confirmed, setConfirmed] = useState(false),
    [confirmedToken, setConfirmedToken] = useState(""),
    [pending, setPending] = useState(false),
    [refreshing, startRefresh] = useTransition(),
    [error, setError] = useState(""),
    [saved, setSaved] = useState(false),
    [changed, setChanged] = useState(false),
    [preview, setPreview] = useState<{ body: string; token: string } | null>(null),
    retry = useRef({ key: "", data: "" }),
    previousToken = useRef(reviewToken),
    dirtyRef = useRef(false),
    router = useRouter();
  useUnsavedPatientChanges(dirty);
  useEffect(() => {
    if (previousToken.current !== reviewToken) {
      previousToken.current = reviewToken;
      setConfirmed(false);
      setPreview(null);
      if (dirtyRef.current) setChanged(true);
    }
  }, [reviewToken]);
  const validPreview = preview !== null && preview.token === reviewToken,
    validConfirmation = confirmed && confirmedToken === reviewToken;
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending || refreshing || unavailable) return;
    setError("");
    setSaved(false);
    const form = e.currentTarget,
      raw = payload(new FormData(form));
    if (previewReply && !validPreview) {
      setPreview({ body: String(raw.body), token: reviewToken });
      setConfirmed(false);
      return;
    }
    const d = {
        ...raw,
        ...(mode === "PATIENT"
          ? { selfAttested: validConfirmation }
          : { reviewed: validConfirmation }),
      },
      data = JSON.stringify(d);
    if (data !== retry.current.data) retry.current = { data, key: crypto.randomUUID() };
    setPending(true);
    try {
      const r = await clinicalMessagingAction(mode, { ...d, operationKey: retry.current.key });
      if (r.error) setError(r.error);
      else {
        dirtyRef.current = false;
        setDirty(false);
        setConfirmed(false);
        setSaved(true);
        setChanged(false);
        setPreview(null);
        const body = form.elements.namedItem("body");
        if (body instanceof HTMLTextAreaElement) body.value = "";
        startRefresh(() => {
          if (newConversation && r.id) router.push(`/portal/messages?conversation=${r.id}`);
          else router.refresh();
        });
      }
    } catch {
      setError("Unable to confirm save. Retry unchanged to check the original result.");
    } finally {
      setPending(false);
    }
  }
  return (
    <form
      className="stack"
      onSubmit={save}
      onChange={(e) => {
        dirtyRef.current = true;
        setDirty(true);
        setSaved(false);
        if (!(e.target instanceof HTMLInputElement && e.target.name === "confirmation")) {
          setConfirmed(false);
          setPreview(null);
        }
      }}
    >
      {changed && (
        <p role="status" className="notice">
          Conversation changed. Your draft is retained. Review the updated history and confirm
          again.
        </p>
      )}
      <fieldset className="stack" disabled={pending || refreshing || unavailable}>
        {children}
        {validPreview && (
          <section className="notice" aria-label="Patient-visible reply preview">
            <h3>Patient-visible reply preview</h3>
            <p className="preserve-whitespace">{preview.body}</p>
            <p>
              This reply will appear in the patient's portal conversation. No email or text is sent.
            </p>
          </section>
        )}
        {(!previewReply || validPreview) && (
          <label className="check">
            <input
              name="confirmation"
              type="checkbox"
              required
              checked={validConfirmation}
              onChange={(e) => {
                setConfirmed(e.target.checked);
                setConfirmedToken(reviewToken);
              }}
            />
            {confirmation}
          </label>
        )}
        <button className="button primary" type="submit">
          {pending || refreshing
            ? "Saving…"
            : previewReply && !validPreview
              ? "Preview patient reply"
              : submit}
        </button>
      </fieldset>
      {mode !== "POLICY" && (
        <button
          className="button secondary"
          type="button"
          disabled={pending || refreshing}
          onClick={() => {
            setError("");
            startRefresh(() => router.refresh());
          }}
        >
          Refresh conversation (keep draft)
        </button>
      )}
      {unavailable && (
        <p className="notice">Sending is paused by the practice. Your draft is retained here.</p>
      )}
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      {saved && (
        <p role="status" className="notice">
          Saved. The conversation has been updated.
        </p>
      )}
    </form>
  );
}

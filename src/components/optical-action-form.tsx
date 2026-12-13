"use client";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { opticalAction } from "@/app/optical-actions";
import { Field } from "./forms";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
export function OpticalActionForm({
  id,
  version,
  basisFingerprint,
  status,
  canAdjust,
  stockLines,
}: {
  id: string;
  version: number;
  basisFingerprint: string;
  status: string;
  canAdjust: boolean;
  stockLines: { id: string; description: string }[];
}) {
  const router = useRouter(),
    retry = useRef({ payload: "", key: "" }),
    [source] = useState({ version, basisFingerprint }),
    [kind, setKind] = useState(
      status === "QUOTE"
        ? "ISSUE"
        : status === "ORDERED"
          ? "IN_LAB"
          : status === "IN_LAB"
            ? "READY"
            : status === "READY"
              ? "DELIVERED"
              : "RETURN",
    ),
    [pending, setPending] = useState(false),
    [dirty, setDirty] = useState(false),
    [reviewed, setReviewed] = useState(false),
    [error, setError] = useState(""),
    [refreshing, start] = useTransition();
  useUnsavedPatientChanges(dirty);
  const names: Record<string, string> = {
    ISSUE: "Issue order and invoice; reserve stock",
    IN_LAB: "Record manual lab processing",
    READY: "Record ready / receiving check",
    DELIVERED: "Deliver order and consume reserved stock",
    CANCEL: status === "QUOTE" ? "Cancel unbilled quote" : "Cancel order and void invoice",
    RETURN: "Return full order and void invoice",
  };
  const allowed =
    status === "QUOTE"
      ? ["ISSUE", "CANCEL"]
      : status === "ORDERED"
        ? ["IN_LAB", "READY", ...(canAdjust ? ["CANCEL"] : [])]
        : status === "IN_LAB"
          ? ["READY", ...(canAdjust ? ["CANCEL"] : [])]
          : status === "READY"
            ? ["DELIVERED", ...(canAdjust ? ["CANCEL"] : [])]
            : status === "DELIVERED" && canAdjust
              ? ["RETURN"]
              : [];
  if (!allowed.length)
    return (
      <p>
        No further actions are available here.
        {status === "DELIVERED" && !canAdjust
          ? " An administrator handles full-order returns."
          : ""}
      </p>
    );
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
            id,
            ...source,
            kind,
            reference: String(fd.get("reference") ?? ""),
            reason: String(fd.get("reason") ?? ""),
            restockLineIds: fd.getAll("restockLineIds").map(String),
            reviewed: fd.get("reviewed") === "on",
          },
          serialized = JSON.stringify(payload);
        if (retry.current.payload !== serialized)
          retry.current = { payload: serialized, key: crypto.randomUUID() };
        setPending(true);
        setError("");
        try {
          const result = await opticalAction("ACTION", {
            ...payload,
            operationKey: retry.current.key,
          });
          if (result.error) setError(result.error);
          else {
            setDirty(false);
            start(() => router.refresh());
          }
        } catch {
          setError("Unable to confirm action. Retry unchanged to safely check its result.");
        } finally {
          setPending(false);
        }
      }}
    >
      <fieldset className="stack" disabled={pending || refreshing}>
        <Field label="Order action">
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            {allowed.map((a) => (
              <option key={a} value={a}>
                {names[a]}
              </option>
            ))}
          </select>
        </Field>
        {kind === "ISSUE" && (
          <p className="notice">
            This posts the reviewed quoted charges to the patient account and reserves selected
            stock. It does not deliver goods, take payment or record prescription release.
          </p>
        )}
        {(kind === "RETURN" || (kind === "CANCEL" && status !== "QUOTE")) && (
          <p className="notice">
            Full-order financial correction. Existing allocations are reversed to patient account
            credit; no cash/card refund is sent. Active claims or closed periods may require
            resolution first.
          </p>
        )}
        {kind === "RETURN" && (
          <>
            <p>
              Restock only items actually returned and suitable for inventory. Unchecked lines
              remain consumed. This does not issue a replacement or change the prescription.
            </p>
            {stockLines.map((l) => (
              <label className="check" key={l.id}>
                <input type="checkbox" name="restockLineIds" value={l.id} /> Return to original
                stock / lot: {l.description}
              </label>
            ))}
          </>
        )}
        <Field label="Lab / receiving / delivery reference">
          <input
            name="reference"
            required={["IN_LAB", "READY", "DELIVERED"].includes(kind)}
            minLength={3}
            maxLength={200}
          />
        </Field>
        <Field label="Order action reason">
          <textarea name="reason" required minLength={3} maxLength={500} />
        </Field>
        <label className="check">
          <input
            type="checkbox"
            name="reviewed"
            checked={reviewed}
            onChange={(e) => setReviewed(e.target.checked)}
            required
          />{" "}
          I reviewed the current prescription, order, stock units, physical disposition and
          financial effects of this action.
        </label>
        {error && (
          <p className="notice" role="alert">
            {error}
          </p>
        )}
        <button className="button primary" type="submit">
          {pending || refreshing ? "Recording…" : "Record reviewed order action"}
        </button>
        {!canAdjust && status !== "QUOTE" && (
          <p>An administrator must review cancellation of an issued order.</p>
        )}
      </fieldset>
    </form>
  );
}

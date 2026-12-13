"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { correctPrescriptionAction } from "@/app/actions";
import { Field } from "./forms";
type Parameters = { OD: Record<string, string>; OS: Record<string, string>; notes?: string };
export function PrescriptionCorrectionForm({
  id,
  basisFingerprint,
  parameters,
  expiresAt,
  medicalReason,
  contactLens,
  released,
}: {
  id: string;
  basisFingerprint: string;
  parameters: Parameters;
  expiresAt: string;
  medicalReason: string;
  contactLens: boolean;
  released: boolean;
}) {
  const router = useRouter(),
    retry = useRef({ payload: "", key: "" });
  const [kind, setKind] = useState("REPLACE"),
    [pending, setPending] = useState(false),
    [error, setError] = useState("");
  const [reviewed, setReviewed] = useState(false);
  useEffect(() => setReviewed(false), [basisFingerprint]);
  return (
    <details className="subcard">
      <summary>Correct this prescription</summary>
      <form
        className="stack"
        onChange={(e) => {
          if (!(e.target instanceof HTMLInputElement && e.target.name === "reviewed"))
            setReviewed(false);
        }}
        onSubmit={async (e) => {
          e.preventDefault();
          if (pending) return;
          const form = new FormData(e.currentTarget),
            eye = (side: string) =>
              Object.fromEntries(
                ["sphere", "cylinder", "axis", "add", "brand", "baseCurve", "diameter"].map((k) => [
                  k,
                  String(form.get(`${side}.${k}`) ?? ""),
                ]),
              );
          const payload = {
            prescriptionId: id,
            basisFingerprint,
            reason: String(form.get("reason")),
            kind,
            reviewed: form.get("reviewed") === "on",
            ...(kind === "REPLACE"
              ? {
                  replacement: {
                    expiresAt: String(form.get("expiresAt")),
                    medicalReason: String(form.get("medicalReason") ?? ""),
                    parameters: {
                      OD: eye("OD"),
                      OS: eye("OS"),
                      notes: String(form.get("notes") ?? ""),
                    },
                  },
                }
              : {}),
          };
          const serialized = JSON.stringify(payload);
          if (retry.current.payload !== serialized)
            retry.current = { payload: serialized, key: crypto.randomUUID() };
          setPending(true);
          setError("");
          try {
            const result = await correctPrescriptionAction({
              ...payload,
              operationKey: retry.current.key,
            });
            if (result.error) setError(result.error);
            else {
              router.push(`/prescriptions/${result.replacementId ?? id}`);
              router.refresh();
            }
          } catch {
            setError(
              "Unable to confirm the correction. Retry without changing the form to safely check its result.",
            );
          } finally {
            setPending(false);
          }
        }}
      >
        <p>
          Corrections are permanent and attributed to you. The original values and any release
          evidence remain available.
        </p>
        <Field label="Correction">
          <select value={kind} onChange={(e) => setKind(e.target.value)} disabled={pending}>
            <option value="REPLACE">Issue a replacement</option>
            <option value="VOID">Void without replacement</option>
          </select>
        </Field>
        {kind === "REPLACE" && (
          <>
            <p>
              Review the prefilled values. This creates a new prescription for the same patient and
              type, with its own paper-release requirement.
            </p>
            {(["OD", "OS"] as const).map((eye) => (
              <fieldset key={eye} disabled={pending}>
                <legend>{eye} · Replacement values</legend>
                <div className="form-grid">
                  {[
                    "sphere",
                    "cylinder",
                    "axis",
                    "add",
                    ...(contactLens ? ["brand", "baseCurve", "diameter"] : []),
                  ].map((key) => (
                    <Field label={`${eye} ${key}`} key={key}>
                      <input
                        name={`${eye}.${key}`}
                        defaultValue={parameters[eye][key] ?? ""}
                        required={
                          key === "sphere" || ["brand", "baseCurve", "diameter"].includes(key)
                        }
                      />
                    </Field>
                  ))}
                </div>
              </fieldset>
            ))}
            <Field label="Replacement expiration">
              <input type="date" name="expiresAt" required defaultValue={expiresAt} />
            </Field>
            <Field label="Reason for shortened validity">
              <textarea name="medicalReason" defaultValue={medicalReason} maxLength={3000} />
            </Field>
            <Field label="Replacement instructions">
              <textarea name="notes" defaultValue={parameters.notes ?? ""} maxLength={3000} />
            </Field>
          </>
        )}
        <Field label="Correction reason">
          <textarea name="reason" required minLength={3} maxLength={2000} rows={3} />
        </Field>
        <label className="check">
          <input
            type="checkbox"
            name="reviewed"
            required
            checked={reviewed}
            onChange={(e) => setReviewed(e.target.checked)}
          />{" "}
          I reviewed the original prescription,{" "}
          {released ? "its recorded release evidence" : "its pending release"}
          {kind === "REPLACE" ? ", and every replacement value" : ""}.
        </label>
        {error && (
          <p role="alert" className="notice">
            {error}
          </p>
        )}
        <button type="submit" className="button primary" disabled={pending}>
          {pending
            ? "Recording correction…"
            : kind === "REPLACE"
              ? "Issue reviewed replacement"
              : "Void reviewed prescription"}
        </button>
      </form>
    </details>
  );
}

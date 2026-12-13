"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { appointmentChangeAction } from "@/app/visit-actions";
import type { AppointmentWorkspace } from "@/lib/visits/service";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
export function AppointmentExceptions({ initial: w }: { initial: AppointmentWorkspace }) {
  const [reason, setReason] = useState(""),
    [reviewed, setReviewed] = useState(false),
    [pending, setPending] = useState(false),
    [error, setError] = useState("");
  const keys = useRef({ fingerprint: "", key: "" }),
    router = useRouter();
  useUnsavedPatientChanges(Boolean(reason || reviewed));
  const operation = w.appointment.status === "NO_SHOW" ? "RESTORE_NO_SHOW" : "NO_SHOW";
  if (
    !w.canManage ||
    w.appointment.encounterId ||
    !["SCHEDULED", "NO_SHOW"].includes(w.appointment.status)
  )
    return null;
  return (
    <section className="card padded">
      <h2>{operation === "NO_SHOW" ? "Record a no-show" : "Correct a no-show"}</h2>
      <p>
        No-shows are explicit attendance records. Marking a no-show is allowed only after its
        scheduled start and before an encounter exists. Corrections retain the original evidence.
      </p>
      <form
        className="billing-form"
        onSubmit={async (e) => {
          e.preventDefault();
          const input = {
              appointmentId: w.appointment.id,
              version: w.appointment.version,
              operation,
              reason,
              reviewed,
            },
            fingerprint = JSON.stringify(input);
          if (keys.current.fingerprint !== fingerprint)
            keys.current = { fingerprint, key: crypto.randomUUID() };
          setPending(true);
          setError("");
          try {
            const r = await appointmentChangeAction({ ...input, operationKey: keys.current.key });
            if (!r.ok) {
              setError(r.error);
              return;
            }
            setReason("");
            setReviewed(false);
            router.replace(`/appointments/${w.appointment.id}?saved=yes`);
            router.refresh();
          } catch {
            setError("Connection unavailable. Retry unchanged details; your edits are retained.");
          } finally {
            setPending(false);
          }
        }}
      >
        <fieldset disabled={pending}>
          <label>
            Attendance reason
            <textarea
              aria-label="Attendance reason"
              required
              minLength={3}
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <label className="billing-check">
            <input
              type="checkbox"
              required
              checked={reviewed}
              onChange={(e) => setReviewed(e.target.checked)}
            />
            I verified attendance and reviewed the appointment
          </label>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button className="button secondary">
            {operation === "NO_SHOW" ? "Mark no-show" : "Correct no-show to scheduled"}
          </button>
        </fieldset>
      </form>
    </section>
  );
}

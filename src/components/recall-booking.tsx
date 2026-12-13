"use client";
import type { openingSuggestions } from "@/lib/recalls/service";
import { RecallForm } from "./recall-form";
export function RecallBooking({
  w,
  index,
}: {
  w: Awaited<ReturnType<typeof openingSuggestions>>;
  index: number;
}) {
  const m = w.matches[index];
  return (
    <RecallForm
      mode="BOOK"
      target={`/patients/${m.row.patientId}/recalls`}
      reviewToken={`${m.basisFingerprint}:${w.openingFingerprint}`}
      payload={(fd) => ({
        patientId: m.row.patientId,
        recordId: m.row.recordId,
        version: m.row.version,
        basisFingerprint: m.basisFingerprint,
        opening: w.opening,
        openingFingerprint: w.openingFingerprint,
        reason: String(fd.get("reason")),
      })}
      submit={
        m.preferences.targetAppointmentId
          ? "Confirm and move appointment"
          : "Confirm and book appointment"
      }
      confirmation="I confirmed the patient accepts this time and reviewed this entry, current availability and any existing appointment to move."
    >
      <p>
        {m.preferences.targetAppointmentId
          ? "This moves the selected existing appointment and preserves its history."
          : "This creates a new appointment."}{" "}
        Booking is checked again when confirmed. No message is sent.
      </p>
      <label>
        Booking confirmation note
        <textarea name="reason" required minLength={3} maxLength={2000} />
      </label>
    </RecallForm>
  );
}

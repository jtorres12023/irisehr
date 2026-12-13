import { eventStamp } from "@/lib/event-time";
import type { revisionTimeEvidenceTx } from "@/lib/timestamp-evidence";
type Evidence = Awaited<ReturnType<typeof revisionTimeEvidenceTx>>[string];
export function EventTimeEvidence({ value, timezone }: { value: Evidence; timezone: string }) {
  return (
    <div className="record-update-meta event-time-evidence">
      <p>
        {value.status === "UTC_CONTRACT"
          ? "UTC storage basis recorded."
          : value.status === "INVESTIGATED"
            ? "Investigated time interpretation; original history remains unchanged."
            : "Original event time has an unverified timezone basis; no offset has been inferred."}
      </p>
      <p>
        Original stored value: <code>{value.originalValue}</code> (no timezone in original field).
      </p>
      {value.interpretedAt && (
        <p>Interpreted event time: {eventStamp(value.interpretedAt, timezone)}</p>
      )}
      {value.entry && (
        <details>
          <summary>Timestamp evidence</summary>
          <p>{value.entry.reason}</p>
          <p>{value.entry.evidence}</p>
          <p>
            Basis: {value.entry.basisZone || "Unverified"} · Recorded by {value.entry.recordedBy} ·{" "}
            {eventStamp(value.entry.createdAt, timezone)}
          </p>
          <p>
            Evidence version {value.entry.version} · Source hash{" "}
            <code>{value.entry.sourceHash}</code>
          </p>
        </details>
      )}
    </div>
  );
}

import { stageLabels, summarizeRefraction, type RefractionView } from "@/lib/instruments/contract";
import Link from "next/link";
export function RefractionRecords({ records }: { records: RefractionView[] }) {
  return (
    <div className="stack">
      {records.length ? (
        records.map((r) => (
          <section className="refraction-record" key={r.id}>
            <div className="refraction-record-heading">
              <div>
                <span className="eyebrow">
                  {r.source.kind === "MANUAL" ? "MANUAL ENTRY" : "DEVICE IMPORT"}
                </span>
                <h3>{stageLabels[r.measurements.stage]}</h3>
                <p>
                  {r.source.name}
                  {r.source.manufacturer
                    ? ` · ${r.source.manufacturer} ${r.source.model || ""}`
                    : ""}
                </p>
              </div>
              <span className="badge signed">Reviewed</span>
            </div>
            <pre className="measurement-summary">{summarizeRefraction(r.measurements)}</pre>
            <small>
              Reviewed by {r.reviewerName} · {r.recordedAt}
              {r.source.adapter ? ` · ${r.source.adapter}` : ""}
            </small>
            {r.source.messageId && (
              <small>
                Source message: {r.source.messageId} · Received{" "}
                {r.source.receivedAt || "not recorded"}
              </small>
            )}
            {r.importId && (
              <Link className="text-link no-print" href={`/imports/${r.importId}`}>
                View original import and review
              </Link>
            )}
            {r.reviewNote && <p className="preserve review-note">Review note: {r.reviewNote}</p>}
          </section>
        ))
      ) : (
        <p className="compact-empty">
          No reviewed structured refractions recorded for this encounter.
        </p>
      )}
    </div>
  );
}

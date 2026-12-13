import type { Prisma } from "@prisma/client";
import { requestSnapshotSchema, responseSchema, type EligibilityView } from "./contract";
type Row = Prisma.EligibilityRequestGetPayload<{
  include: { result: { include: { review: true } } };
}>;
export function eligibilityViews(rows: Row[]): EligibilityView[] {
  return rows.map((r) => ({
    id: r.id,
    actorName: r.actorName,
    createdAt: r.createdAt.toISOString(),
    retryOfId: r.retryOfId,
    snapshot: requestSnapshotSchema.parse(r.snapshot),
    result: r.result
      ? {
          id: r.result.id,
          outcome: r.result.outcome,
          rawPayload: r.result.rawPayload,
          normalized: r.result.normalized ? responseSchema.parse(r.result.normalized) : null,
          errorCode: r.result.errorCode,
          errorMessage: r.result.errorMessage,
          createdAt: r.result.createdAt.toISOString(),
          review: r.result.review
            ? {
                decision: r.result.review.decision,
                note: r.result.review.note,
                actorName: r.result.review.actorName,
                createdAt: r.result.review.createdAt.toISOString(),
                evidenceId: r.result.review.evidenceId,
              }
            : null,
        }
      : null,
  }));
}

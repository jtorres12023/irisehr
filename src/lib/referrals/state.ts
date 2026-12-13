import type { ClinicalReferralEvent } from "@prisma/client";
import type { ReferralEventData } from "./contract";
type Follow = {
  stage: string;
  reviewId: string | null;
  exceptionId: string | null;
  resultsComplete: boolean;
};
export function referralState(f: Follow, events: ClinicalReferralEvent[]) {
  const lastReopen = events.filter((e) => e.kind === "REOPENED").at(-1)?.version ?? 0,
    closed = events.filter((e) => e.kind === "CLOSED" && e.version > lastReopen).at(-1),
    data = closed?.data as ReferralEventData | undefined,
    closedCurrent =
      !!closed &&
      ((data?.mode === "COMPLETED" && f.stage === "COMPLETE" && data.reviewId === f.reviewId) ||
        (data?.mode === "EXCEPTION" &&
          f.stage === "EXCEPTION" &&
          data.exceptionId === f.exceptionId)),
    voided = events
      .filter((e) => e.kind === "DISPATCH_VOIDED")
      .map((e) => (e.data as ReferralEventData).dispatchId),
    dispatches = events.filter((e) => e.kind === "DISPATCH_RECORDED" && !voided.includes(e.id));
  let stage: keyof typeof import("./contract").referralLabels;
  if (f.stage === "CANCELLED") stage = "CANCELLED";
  else if (closedCurrent) stage = "CLOSED";
  else if (["COMPLETE", "EXCEPTION"].includes(f.stage)) stage = "READY_TO_CLOSE";
  else if (f.stage === "NEEDS_REVIEW") stage = "NEEDS_REVIEW";
  else if (f.stage === "FOLLOW_UP") stage = "FOLLOW_UP";
  else if (dispatches.length || (f.resultsComplete === false && f.reviewId))
    stage = "AWAITING_RESPONSE";
  else if (events.some((e) => e.kind === "PACKET_PREPARED")) stage = "READY_TO_SEND";
  else stage = "NEEDS_PACKET";
  return {
    stage,
    active: !["CLOSED", "CANCELLED"].includes(stage),
    closed: closed ?? null,
    closedCurrent,
    dispatches,
    voided,
  };
}

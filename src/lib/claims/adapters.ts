import { adapterId, type ClaimsAdapter, type ClaimSnapshot, type ClaimAck } from "./contract";
function response(id: string, s: ClaimSnapshot, scenario: string) {
  const events: ClaimAck["events"] = [
    {
      level: "TRANSPORT",
      status: "ACCEPTED",
      code: "SIM_RECEIVED",
      message: "The local simulator received this submission.",
      reference: `sim-transport-${id}`,
    },
  ];
  events.push({
    level: "CLEARINGHOUSE",
    status: scenario === "CLEARINGHOUSE_REJECTED" ? "REJECTED" : "ACCEPTED",
    code: scenario === "CLEARINGHOUSE_REJECTED" ? "SIM_CODE_REVIEW" : "SIM_ACCEPTED",
    message:
      scenario === "CLEARINGHOUSE_REJECTED"
        ? "Synthetic rejection: review the procedure code and diagnosis pointers."
        : "Simulated clearinghouse acceptance only. No payer approval, coverage, or payment is established.",
    reference: `sim-ch-${id}`,
  });
  if (scenario === "PAYER_REJECTED")
    events.push({
      level: "PAYER",
      status: "REJECTED",
      code: "SIM_MEMBER_REVIEW",
      message: "Synthetic payer rejection: review subscriber and member details.",
      reference: `sim-payer-${id}`,
    });
  return {
    schemaVersion: 1,
    environment: "SANDBOX",
    correlation: {
      submissionId: id,
      claimId: s.claimId,
      invoiceId: s.invoiceId,
      payerId: s.policy.data.payerId,
      totalMinor: s.totalMinor,
    },
    events,
  };
}
/** Local only: no endpoint, credentials, SDK or external request. A live adapter needs separate enrollment and certification. */
const simulator: ClaimsAdapter = {
  id: adapterId,
  environment: "SANDBOX",
  async send(id, s, scenario) {
    if (scenario === "TIMEOUT")
      throw new Error("Simulated transmission timeout; receipt is uncertain.");
    if (scenario === "MALFORMED") return JSON.stringify({ simulation: true, invalid: true });
    const r = response(id, s, scenario);
    if (scenario === "MISMATCH") r.correlation.submissionId = "unrelated-request";
    return JSON.stringify(r);
  },
  async lookup(id, s, scenario) {
    return JSON.stringify(
      response(
        id,
        s,
        ["MALFORMED", "MISMATCH"].includes(scenario)
          ? "CLEARINGHOUSE_REJECTED"
          : scenario === "TIMEOUT"
            ? "ACCEPTED"
            : scenario,
      ),
    );
  },
};
export function claimsAdapter(id: string) {
  if (id !== adapterId) throw new Error("Only the local claim simulator is connected.");
  return simulator;
}

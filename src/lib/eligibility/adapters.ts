import {
  simulatorId,
  simulatedPayers,
  type EligibilityAdapter,
  type EligibilityResponse,
  type EligibilitySnapshot,
} from "./contract";
/** Deliberately no fetch, SDK, credentials, endpoints or real payer IDs in the registered adapter. */
export const simulator: EligibilityAdapter = {
  id: simulatorId,
  environment: "SANDBOX",
  payers: simulatedPayers,
  async check(requestId, snapshot) {
    if (snapshot.scenario === "TIMEOUT")
      return {
        outcome: "ERROR",
        code: "TIMEOUT",
        message: "The simulated connection timed out. No coverage determination was returned.",
        rawPayload: JSON.stringify({ simulation: true, requestId, error: "TIMEOUT" }),
      };
    if (snapshot.scenario === "REJECTED")
      return {
        outcome: "REJECTED",
        code: "SUBSCRIBER_NOT_FOUND",
        message:
          "The simulated payer rejected the request. This is not a finding of inactive coverage.",
        rawPayload: JSON.stringify({
          simulation: true,
          requestId,
          rejection: {
            code: "SUBSCRIBER_NOT_FOUND",
            description: "Synthetic subscriber could not be identified.",
          },
        }),
      };
    const partial = ["PARTIAL", "UNKNOWN"].includes(snapshot.scenario),
      unknown = snapshot.scenario === "UNKNOWN",
      inactive = snapshot.scenario === "INACTIVE",
      notCovered = snapshot.scenario === "SERVICE_NOT_COVERED";
    const result: EligibilityResponse = {
      schemaVersion: 1,
      transactionId: `sim-${requestId}`,
      reportedAt: new Date().toISOString(),
      correlation: {
        requestId,
        patientId: snapshot.patient.id,
        policyId: snapshot.policy.id,
        memberId: snapshot.policy.data.memberId,
        dateOfBirth: snapshot.patient.dateOfBirth,
        providerId: snapshot.provider.id,
        locationId: snapshot.location.id,
        payerId: snapshot.payerId,
        serviceDate: snapshot.serviceDate,
        category: snapshot.category,
      },
      coverageStatus: unknown ? "UNKNOWN" : inactive ? "INACTIVE" : "ACTIVE",
      serviceStatus: unknown ? "UNKNOWN" : inactive || notCovered ? "NOT_COVERED" : "COVERED",
      completeness: partial ? "PARTIAL" : "COMPLETE",
      benefits: {
        copay: partial || inactive || notCovered ? null : "0.00",
        deductibleRemaining: partial || inactive || notCovered ? null : "125.50",
        allowance: partial || inactive || notCovered ? null : "150.00",
        coinsurancePercent: partial || inactive || notCovered ? null : "20",
        currency: "USD",
      },
      inNetwork: partial ? null : true,
      authorizationRequired: partial ? null : false,
      warnings: partial
        ? [
            "Some benefit amounts, network status, and authorization requirements were not returned. Unknown values must not be treated as zero or no requirement.",
          ]
        : notCovered
          ? ["The plan is active, but the requested service was reported as not covered."]
          : [],
      notes:
        "Fictional data generated locally for workflow testing. This is not a VSP, medical-payer, or clearinghouse response.",
    };
    if (snapshot.scenario === "MISMATCH") result.correlation.memberId = "WRONG-SYNTHETIC-MEMBER";
    if (snapshot.scenario === "MALFORMED")
      return {
        outcome: "RESPONSE",
        rawPayload: JSON.stringify({ ...result, benefits: { ...result.benefits, copay: -10 } }),
      };
    return { outcome: "RESPONSE", rawPayload: JSON.stringify(result) };
  },
};
export function eligibilityAdapter(id: string): EligibilityAdapter {
  if (id !== simulatorId)
    throw new Error(
      "This eligibility provider is not connected. Only the local simulator is available.",
    );
  return simulator;
}

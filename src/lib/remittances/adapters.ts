import { remittanceAdapterId, type RemittanceAdapter, type RemittanceData } from "./contract";
const simulator: RemittanceAdapter = {
  id: remittanceAdapterId,
  environment: "SANDBOX",
  receive(submissionId, s, scenario, reference, reportedOn) {
    if (scenario === "MALFORMED")
      return JSON.stringify({ simulation: true, invalid: true, reference });
    const lines: RemittanceData["lines"] = s.services.map((l) => {
      const denied = scenario === "DENIED",
        billed = l.amountMinor,
        adjustment = denied ? 0 : Math.floor(billed / 5),
        patient = denied ? 0 : Math.floor(billed / 5),
        unresolved = denied
          ? billed
          : scenario === "PARTIAL"
            ? Math.floor((billed - adjustment - patient) / 2)
            : 0,
        paid = denied ? 0 : billed - adjustment - patient - unresolved;
      return {
        invoiceLineId: l.id,
        billedMinor: billed,
        allowedMinor: denied ? null : billed - adjustment,
        paidMinor: paid,
        adjustmentMinor: adjustment,
        patientMinor: patient,
        unresolvedMinor: unresolved,
        outcome: denied ? "DENIED" : unresolved > 0 ? "PARTIAL" : "SETTLED",
        adjustmentReason: adjustment ? "Synthetic contractual adjustment" : "",
        patientReason:
          patient && scenario !== "MISSING_REASON"
            ? "Synthetic payer-assigned deductible; review required"
            : "",
        denialReason: denied ? "Synthetic denial: additional documentation required" : "",
      };
    });
    const d: RemittanceData = {
      schemaVersion: 1,
      environment: "SANDBOX",
      reference,
      payerId: scenario === "WRONG_PAYER" ? "UNRELATED-PAYER" : s.policy.data.payerId,
      submissionId: scenario === "UNMATCHED" ? "unmatched-submission" : submissionId,
      claimId: s.claimId,
      invoiceId: s.invoiceId,
      patientId: s.patient.id,
      reportedOn,
      currency: "USD",
      paymentReference: `SIM-PAY-${reference}`,
      paymentTotalMinor: lines.reduce((n, l) => n + l.paidMinor, 0),
      lines,
    };
    if (scenario === "UNBALANCED") d.lines[0].paidMinor += 1;
    return JSON.stringify(d);
  },
};
export function remittanceAdapter(id: string) {
  if (id !== remittanceAdapterId)
    throw new Error("Only the local remittance simulator is connected.");
  return simulator;
}

export interface StatementNotificationAdapter {
  environment: "SANDBOX" | "LIVE";
  send(input: { id: string; recipient: string; body: string; channel: "EMAIL" | "SMS" }): {
    status: "SIMULATED";
    reference: string;
  };
}
/** Local transport only; no provider SDK, fetch, credentials, attachment or patient portal link. */
export const statementSimulator: StatementNotificationAdapter = {
  environment: "SANDBOX",
  send(input) {
    return { status: "SIMULATED", reference: `sim-statement-${input.id}` };
  },
};
export function statementMessage(practiceName: string) {
  return `${practiceName}: Please contact the practice to review an account statement. Local notification preview only.`;
}

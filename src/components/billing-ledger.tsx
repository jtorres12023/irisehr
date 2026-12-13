"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import { billingAction } from "@/app/billing-actions";
import { money, invoiceBalance, paymentAvailable, type AccountData } from "@/lib/billing/contract";
import { Badge } from "./ui";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
export function LedgerPanel({
  initial,
  adjust,
  mode = "account",
  onAccountChange,
}: {
  initial: AccountData;
  adjust: boolean;
  mode?: "account" | "checkout";
  onAccountChange?: (a: AccountData) => void;
}) {
  const [a, setA] = useState(initial),
    [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [dirtyForms, setDirtyForms] = useState<Set<string>>(new Set()),
    [receipt, setReceipt] = useState<string | null>(null),
    [correction, setCorrection] = useState("ADJUST"),
    [method, setMethod] = useState("CASH");
  const keys = useRef(new Map<string, string>());
  useUnsavedPatientChanges(dirtyForms.size > 0);
  async function submit(operation: string, form: HTMLFormElement, extra: Record<string, unknown>) {
    setPending(true);
    setError("");
    setMessage("");
    const payload = { patientId: a.patient.id, accountVersion: a.patient.billingVersion, ...extra },
      fingerprint = JSON.stringify({ operation, payload });
    if (!keys.current.has(fingerprint)) keys.current.set(fingerprint, crypto.randomUUID());
    try {
      const r = await billingAction(operation, {
        ...payload,
        operationKey: keys.current.get(fingerprint),
      });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      if (r.account) {
        setA(r.account);
        form.reset();
        setDirtyForms((current) => {
          const next = new Set(current);
          next.delete(form.dataset.operation!);
          return next;
        });
        if (operation === "PAYMENT") setMethod("CASH");
        setMessage(
          operation === "PAYMENT"
            ? "Payment recorded. Any amount above the confirmed patient balance is account credit."
            : "Account updated. Original records remain in the history.",
        );
        setReceipt(r.entryId || null);
        onAccountChange?.(r.account);
      }
    } catch {
      setError(
        "Connection unavailable. Your entries remain here. Retry with the same details to safely complete this request.",
      );
    } finally {
      setPending(false);
    }
  }
  const balances = a.invoices.map((i) => ({
      ...i,
      balance: invoiceBalance(i.id, a.entries, a.allocations),
    })),
    patientDue = balances.filter((i) => i.status === "ISSUED" && i.balance.patientMinor > 0),
    issued = balances.filter((i) => i.status === "ISSUED"),
    credits = a.entries.filter(
      (e) => e.kind === "PAYMENT" && paymentAvailable(e.id, a.entries, a.allocations) > 0,
    ),
    activeAllocations = a.allocations.filter(
      (l) => !l.reversesId && !a.allocations.some((n) => n.reversesId === l.id),
    );
  const invoiceOptions = (rows: typeof balances) =>
    rows.map((i) => (
      <option key={i.id} value={i.id}>
        {i.number || "Draft"} · patient {money(i.balance.patientMinor)} · insurance pending{" "}
        {money(i.balance.insuranceMinor)}
      </option>
    ));
  return (
    <div className="billing-stack">
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="notice" role="status">
          {message}{" "}
          {receipt && (
            <a href={`/api/billing/receipt/${receipt}/pdf`} target="_blank" rel="noreferrer">
              Open original receipt
            </a>
          )}
        </p>
      )}
      {mode === "account" && (
        <>
          <section className="card padded">
            <h2>Current account</h2>
            <div className="billing-metrics">
              <div>
                <span>Confirmed patient balance</span>
                <strong>{money(a.totals.patientMinor)}</strong>
              </div>
              <div>
                <span>Insurance pending</span>
                <strong>{money(a.totals.insuranceMinor)}</strong>
              </div>
              <div>
                <span>Unallocated account credit</span>
                <strong>{money(a.totals.creditMinor)}</strong>
              </div>
            </div>
            <p className="muted">
              Insurance-pending charges are not confirmed patient responsibility. Credit applies
              only to confirmed patient charges.
            </p>
          </section>
          <section className="card padded">
            <h2>Invoices</h2>
            {!balances.length && <p>No invoices yet.</p>}
            {balances.map((i) => (
              <div className="billing-row" key={i.id}>
                <div>
                  <Link href={`/billing/invoices/${i.id}`}>
                    <strong>{i.number || "Draft invoice"}</strong>
                  </Link>
                  <p>
                    {i.createdAt.slice(0, 10)} · <Badge status={i.status} />
                  </p>
                </div>
                {i.number ? (
                  <div>
                    <strong>Patient {money(i.balance.patientMinor)}</strong>
                    <p>Insurance pending {money(i.balance.insuranceMinor)}</p>
                    <a href={`/api/billing/invoice/${i.id}/pdf`} target="_blank" rel="noreferrer">
                      Original PDF
                    </a>
                  </div>
                ) : (
                  <span>Unposted draft · {money(i.totalMinor)}</span>
                )}
              </div>
            ))}
          </section>
        </>
      )}
      <section className="card padded">
        <h2>Record a payment received</h2>
        <p className="muted">
          Records money received outside this application. Use an external receipt reference for
          card payments.
        </p>
        <form
          className="billing-form"
          data-operation="payment"
          onChange={(e) => {
            const section = e.currentTarget.dataset.operation!;
            setDirtyForms((current) => new Set([...current, section]));
          }}
          onSubmit={(e) => {
            e.preventDefault();
            const f = e.currentTarget,
              v = new FormData(f);
            void submit("PAYMENT", f, {
              amount: v.get("amount"),
              method: v.get("method"),
              reference: v.get("reference"),
              note: v.get("note"),
              received: true,
              ...(v.get("invoiceId") ? { invoiceId: v.get("invoiceId") } : {}),
            });
          }}
        >
          <fieldset disabled={pending}>
            <div className="billing-fields">
              <label>
                Amount received (USD)
                <input
                  name="amount"
                  inputMode="decimal"
                  required
                  placeholder="0.00"
                  pattern="[0-9]+(\.[0-9]{1,2})?"
                />
              </label>
              <label>
                Payment method
                <select
                  aria-label="Payment method"
                  name="method"
                  value={method}
                  onChange={(e) => setMethod(e.target.value)}
                >
                  {["CASH", "CHECK", "EXTERNAL_CARD", "BANK_TRANSFER", "OTHER"].map((m) => (
                    <option key={m} value={m}>
                      {m.replaceAll("_", " ").toLowerCase()}
                    </option>
                  ))}
                </select>
              </label>
              <label className="billing-wide">
                Apply to invoice
                <select aria-label="Apply to invoice" name="invoiceId">
                  <option value="">Keep as unallocated account credit</option>
                  {invoiceOptions(patientDue)}
                </select>
              </label>
              <label className="billing-wide">
                External receipt / payment reference
                {method !== "CASH" ? " (required)" : " (optional)"}
                <input
                  name="reference"
                  maxLength={120}
                  required={method !== "CASH"}
                  minLength={method !== "CASH" ? 3 : undefined}
                  placeholder="Receipt reference only"
                />
              </label>
            </div>
            <label>
              Payment note
              <textarea name="note" required minLength={3} maxLength={1000} />
            </label>
            <label className="billing-check">
              <input name="received" type="checkbox" required />I confirm this payment has already
              been received
            </label>
            <button className="button primary">
              {pending ? "Posting…" : "Record received payment"}
            </button>
          </fieldset>
        </form>
      </section>
      {!!credits.length && (
        <section className="card padded">
          <h2>Apply existing credit</h2>
          <form
            className="billing-form"
            data-operation="allocation"
            onChange={(e) => {
              const section = e.currentTarget.dataset.operation!;
              setDirtyForms((current) => new Set([...current, section]));
            }}
            onSubmit={(e) => {
              e.preventDefault();
              const f = e.currentTarget,
                v = new FormData(f);
              void submit("ALLOCATE", f, {
                sourceEntryId: v.get("sourceEntryId"),
                invoiceId: v.get("invoiceId"),
                amount: v.get("amount"),
              });
            }}
          >
            <fieldset disabled={pending || !patientDue.length}>
              <label>
                Payment credit
                <select aria-label="Payment credit" name="sourceEntryId" required>
                  {credits.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.receiptNumber} · available{" "}
                      {money(paymentAvailable(e.id, a.entries, a.allocations))}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Invoice
                <select aria-label="Invoice" name="invoiceId" required>
                  {invoiceOptions(patientDue)}
                </select>
              </label>
              <label>
                Amount to apply (USD)
                <input name="amount" inputMode="decimal" required pattern="[0-9]+(\.[0-9]{1,2})?" />
              </label>
              <button className="button secondary">Apply credit</button>
            </fieldset>
          </form>
          {!patientDue.length && <p>No confirmed patient balance is available for this credit.</p>}
        </section>
      )}
      {mode === "account" && !!a.remittances?.length && (
        <section className="card padded">
          <h2>Remittance history</h2>
          {a.remittances.map((r) => (
            <div className="billing-row" key={r.id}>
              <Link href={`/remittances/${r.id}`}>
                <strong>{r.reference}</strong> · SANDBOX
              </Link>
              <Badge status={r.status} />
            </div>
          ))}
        </section>
      )}
      {mode === "account" && (
        <>
          <section className="card padded">
            <h2>Ledger history</h2>
            <p className="muted">
              Posted entries are retained. Negative entries reduce the account; allocation history
              below shows where payments were applied.
            </p>
            <div className="billing-table">
              <table>
                <thead>
                  <tr>
                    <th>Date / recorded by</th>
                    <th>Entry</th>
                    <th>Details</th>
                    <th>Account change</th>
                  </tr>
                </thead>
                <tbody>
                  {a.entries.map((e) => (
                    <tr key={e.id}>
                      <td>
                        {new Date(e.createdAt).toLocaleString()}
                        <br />
                        {e.actorName}
                      </td>
                      <td>
                        {e.kind.toLowerCase()}
                        {e.reversesId && <small>Correction of an earlier entry</small>}
                        {a.entries.some((n) => n.reversesId === e.id) && <small>Reversed</small>}
                      </td>
                      <td>
                        {e.description}
                        {e.remittancePostingId &&
                          a.remittances?.find((r) =>
                            r.postingIds.includes(e.remittancePostingId!),
                          ) && (
                            <p>
                              <Link
                                href={`/remittances/${a.remittances.find((r) => r.postingIds.includes(e.remittancePostingId!))!.id}`}
                              >
                                Remittance source · SANDBOX
                              </Link>
                            </p>
                          )}
                        {e.invoiceId && (
                          <p>
                            <Link href={`/billing/invoices/${e.invoiceId}`}>
                              {a.invoices.find((i) => i.id === e.invoiceId)?.number}
                            </Link>{" "}
                            ·{" "}
                            {e.responsibility === "PATIENT"
                              ? "Patient"
                              : e.responsibility === "INSURANCE_PENDING"
                                ? "Insurance pending"
                                : ""}
                          </p>
                        )}
                        {e.receiptNumber && (
                          <p>
                            <a
                              href={`/api/billing/receipt/${e.id}/pdf`}
                              target="_blank"
                              rel="noreferrer"
                            >
                              {e.receiptNumber} · Original receipt
                            </a>
                            <br />
                            {e.method?.replaceAll("_", " ").toLowerCase()} · {e.reference || "Cash"}
                          </p>
                        )}
                      </td>
                      <td>{money(e.amountMinor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!a.entries.length && <p>No posted ledger entries.</p>}
            <details>
              <summary>Payment allocations ({a.allocations.length})</summary>
              {a.allocations.map((l) => (
                <div className="billing-row" key={l.id}>
                  <div>
                    <strong>
                      {a.invoices.find((i) => i.id === l.invoiceId)?.number} ·{" "}
                      {money(l.amountMinor)}
                    </strong>
                    <p>
                      {a.entries.find((e) => e.id === l.sourceEntryId)?.receiptNumber} · {l.reason}
                    </p>
                    <p>
                      {l.actorName} · {new Date(l.createdAt).toLocaleString()}
                      {l.reversesId
                        ? " · Reversal"
                        : a.allocations.some((n) => n.reversesId === l.id)
                          ? " · Reversed"
                          : ""}
                    </p>
                  </div>
                </div>
              ))}
            </details>
          </section>
        </>
      )}
      {adjust && (
        <details className="card padded">
          <summary>Administrative corrections</summary>
          <p>
            Record credits or reverse incorrect records with a reason. Unapply all allocations
            before reversing a payment. These actions do not transfer or refund money. To correct an
            issued invoice’s services or responsibility, void it and prepare a replacement.
          </p>
          <form
            className="billing-form"
            data-operation="correction"
            onChange={(e) => {
              const section = e.currentTarget.dataset.operation!;
              setDirtyForms((current) => new Set([...current, section]));
            }}
            onSubmit={(e) => {
              e.preventDefault();
              const f = e.currentTarget,
                v = new FormData(f),
                reason = v.get("reason");
              void submit(
                correction,
                f,
                correction === "ADJUST"
                  ? {
                      invoiceId: v.get("invoiceId"),
                      responsibility: v.get("responsibility"),
                      amount: v.get("amount"),
                      reason,
                    }
                  : correction === "UNALLOCATE"
                    ? { allocationId: v.get("allocationId"), reason }
                    : { entryId: v.get("entryId"), reason },
              );
            }}
          >
            <fieldset disabled={pending}>
              <label>
                Correction type
                <select
                  aria-label="Correction type"
                  value={correction}
                  onChange={(e) => setCorrection(e.target.value)}
                >
                  <option value="ADJUST">Credit / write-off</option>
                  <option value="UNALLOCATE">Unapply a payment allocation</option>
                  <option value="REVERSE">Reverse a payment or credit record</option>
                </select>
              </label>
              {correction === "ADJUST" ? (
                <>
                  <label>
                    Invoice
                    <select aria-label="Invoice" name="invoiceId" required>
                      {invoiceOptions(issued)}
                    </select>
                  </label>
                  <label>
                    Responsibility bucket
                    <select aria-label="Responsibility bucket" name="responsibility">
                      <option value="PATIENT">Confirmed patient</option>
                      <option value="INSURANCE_PENDING">Insurance pending</option>
                    </select>
                  </label>
                  <label>
                    Amount to credit (USD)
                    <input
                      name="amount"
                      inputMode="decimal"
                      required
                      pattern="[0-9]+(\.[0-9]{1,2})?"
                    />
                  </label>
                </>
              ) : correction === "UNALLOCATE" ? (
                <label>
                  Allocation
                  <select aria-label="Allocation" name="allocationId" required>
                    {activeAllocations.map((l) => (
                      <option key={l.id} value={l.id}>
                        {a.entries.find((e) => e.id === l.sourceEntryId)?.receiptNumber} →{" "}
                        {a.invoices.find((i) => i.id === l.invoiceId)?.number} ·{" "}
                        {money(l.amountMinor)}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <label>
                  Original entry
                  <select aria-label="Original entry" name="entryId" required>
                    {a.entries
                      .filter(
                        (e) =>
                          ["PAYMENT", "ADJUSTMENT"].includes(e.kind) &&
                          !a.entries.some((n) => n.reversesId === e.id) &&
                          (!e.invoiceId || issued.some((i) => i.id === e.invoiceId)),
                      )
                      .map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.receiptNumber || "Credit"} · {money(e.amountMinor)} · {e.description}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              <label>
                Correction reason
                <textarea name="reason" required minLength={3} maxLength={1000} />
              </label>
              <label className="billing-check">
                <input type="checkbox" required />I reviewed this correction and its effect on the
                account
              </label>
              <button className="button secondary">Post correction</button>
            </fieldset>
          </form>
        </details>
      )}
    </div>
  );
}

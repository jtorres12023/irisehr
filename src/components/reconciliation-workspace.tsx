"use client";
import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatInTimeZone } from "date-fns-tz";
import { money } from "@/lib/billing/contract";
import type { ReconciliationWorkspace as W } from "@/lib/accounting/reconciliation-workspace";
import type { ReconciliationSnapshot } from "@/lib/accounting/reconciliation-service";
import type { StatementPreview, MatchPreview } from "@/lib/accounting/statement-service";
import {
  reconciliationAction,
  reconciliationPreviewAction,
  statementPreviewAction,
  statementMatchPreviewAction,
} from "@/app/reconciliation-actions";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
function Pager({
  current,
  total,
  label,
  href,
}: {
  current: number;
  total: number;
  label: string;
  href: (n: number) => string;
}) {
  return (
    <nav className="billing-actions" aria-label={label}>
      <span>
        Page {current} · {total} records
      </span>
      {current > 1 && <Link href={href(current - 1)}>Previous</Link>}
      {current * 20 < total && <Link href={href(current + 1)}>Next</Link>}
    </nav>
  );
}
function Review() {
  return (
    <>
      <label>
        Reason
        <input name="reason" required minLength={3} maxLength={1000} />
      </label>
      <label className="billing-check">
        <input type="checkbox" name="reviewed" required />I reviewed the evidence and this action
      </label>
    </>
  );
}
function Summary({ s }: { s: Omit<ReconciliationSnapshot, "exceptions" | "sourceChecks"> }) {
  return (
    <>
      <p>
        <strong>{s.status.replaceAll("_", " ")}</strong> · {s.window.from} through{" "}
        {s.window.through} · {s.window.timezone}
      </p>
      <p>
        Source cutoff balances, with current posting/match coverage at capture. This check does not
        close or lock a period.
      </p>
      <div className="report-metric-grid">
        {[
          ["Manual recorded receipts", s.period.manualMinor],
          ["Portal sandbox receipts", s.period.portalMinor],
          ["Payer sandbox receipts", s.period.payerMinor],
          ["Unclassified receipt evidence", s.period.unclassifiedMinor],
          ["Noncash allocations", s.period.allocationMinor],
          ["Gross purchase receipt costs", s.period.purchaseMinor],
          ["Manually statement-matched evidence", s.period.statementMatchedMinor],
        ].map(([label, value]) => (
          <article className="report-metric" key={label}>
            <h3>{label}</h3>
            <p className="report-value">{money(Number(value))}</p>
          </article>
        ))}
      </div>
      <p>
        Bank evidence: {s.bankEvidence.replaceAll("_", " ")} · {s.matchedRowCount}/
        {s.statementRowCount} selected-period statement rows matched. Imported evidence remains
        synthetic; it is not live bank verification.
      </p>
      <details>
        <summary>Cutoff source and journal-backed balance controls</summary>
        {(["patientMinor", "insuranceMinor", "creditMinor", "netMinor"] as const).map((k) => (
          <p key={k}>
            {
              {
                patientMinor: "Patient receivables",
                insuranceMinor: "Insurance receivables",
                creditMinor: "Unapplied patient credit",
                netMinor: "Net signed balance",
              }[k]
            }
            : source {s.sourceBalance ? money(s.sourceBalance[k]) : "Unavailable"} · journal-backed{" "}
            {money(s.journalEvidenceBalance[k])} · difference{" "}
            {s.differences ? money(s.differences[k]) : "Unavailable"}
          </p>
        ))}
        <p>
          These compare preserved source coverage, not account-code balances or a finalized trial
          balance. Partial posting remains explicit.
        </p>
      </details>
      <details>
        <summary>Journal account trial control</summary>
        <p>
          Source-cutoff transactions with current posting coverage. Account labels are captured from
          current configuration; original line labels remain in the journals.
        </p>
        <p>
          Debit {money(s.trialDebitMinor)} · Credit {money(s.trialCreditMinor)} · Difference{" "}
          {money(s.trialDebitMinor - s.trialCreditMinor)}
        </p>
        {s.trialBalance.map((r) => (
          <p key={r.accountId}>
            {r.code} · {r.name}: debit {money(r.debitMinor)} · credit {money(r.creditMinor)} ·
            signed debit less credit {money(r.balanceMinor)}
          </p>
        ))}
      </details>
    </>
  );
}
export function ReconciliationWorkspace({ w }: { w: W }) {
  const router = useRouter(),
    [dirty, setDirty] = useState(false),
    [busy, setBusy] = useState(false),
    [refreshing, startRefresh] = useTransition(),
    [message, setMessage] = useState(""),
    [mode, setMode] = useState<"VIEW" | "RUN" | "IMPORT" | "MATCH" | "REVIEW">(
      w.run ? "VIEW" : w.statement ? "MATCH" : "RUN",
    ),
    [epoch, setEpoch] = useState(0),
    [runPreview, setRunPreview] = useState<ReconciliationSnapshot | null>(null),
    [statementPreview, setStatementPreview] = useState<StatementPreview | null>(null),
    [matchPreview, setMatchPreview] = useState<MatchPreview | null>(null),
    [importBody, setImportBody] = useState<Record<string, unknown> | null>(null),
    [csv, setCsv] = useState(""),
    [selectedIds, setSelectedIds] = useState<string[]>([]),
    [exceptionKey, setExceptionKey] = useState(""),
    retry = useRef({ body: "", key: "" });
  useUnsavedPatientChanges(dirty);
  const locked = busy || refreshing,
    run = w.run,
    statement = w.statement,
    line = statement?.selectedLine;
  const href = (patch: Record<string, string | number>) => {
    const p = new URLSearchParams({
      ...(run ? { run: run.id } : {}),
      ...(statement ? { statement: statement.id } : {}),
      ...(line ? { line: line.id } : {}),
      runPage: String(w.runPage),
      statementPage: String(w.statementPage),
      rowPage: String(w.rowPage),
      exceptionPage: String(w.exceptionPage),
      sourcePage: String(w.sourcePage),
      candidatePage: String(w.candidatePage),
      code: w.code,
    });
    for (const [k, v] of Object.entries(patch)) p.set(k, String(v));
    return "/accounting/reconciliation?" + p;
  };
  const stamp = (v: string) => formatInTimeZone(new Date(v), w.timezone, "MMM d, yyyy h:mm a zzz");
  function choose(next: typeof mode) {
    if (dirty && !window.confirm("Discard unsaved reconciliation changes?")) return false;
    setMode(next);
    setDirty(false);
    setEpoch((n) => n + 1);
    setRunPreview(null);
    setStatementPreview(null);
    setMatchPreview(null);
    setSelectedIds([]);
    setCsv("");
    setMessage("");
    return true;
  }
  function changed() {
    setDirty(true);
    setRunPreview(null);
    setStatementPreview(null);
    setMatchPreview(null);
  }
  const review = (form: HTMLFormElement) => {
    const d = new FormData(form);
    return { reason: String(d.get("reason") || ""), reviewed: d.has("reviewed") };
  };
  async function save(
    kind: "SAVE_RUN" | "IMPORT" | "MATCH" | "UNMATCH" | "REVIEW",
    body: Record<string, unknown>,
  ) {
    const text = JSON.stringify({ kind, body });
    if (retry.current.body !== text) retry.current = { body: text, key: crypto.randomUUID() };
    setBusy(true);
    setMessage("");
    try {
      const r = await reconciliationAction(kind, { ...body, operationKey: retry.current.key });
      if (!r.ok) {
        setMessage(r.error);
        return;
      }
      retry.current = { body: "", key: "" };
      setDirty(false);
      setEpoch((n) => n + 1);
      setRunPreview(null);
      setStatementPreview(null);
      setMatchPreview(null);
      setSelectedIds([]);
      setMessage(
        kind === "SAVE_RUN"
          ? "Reconciliation evidence saved. Open items remain visible; no period was locked."
          : kind === "IMPORT"
            ? "Statement imported with immutable rows."
            : kind === "MATCH"
              ? "Reviewed statement match saved. Source provenance is unchanged."
              : kind === "UNMATCH"
                ? "Match released with attributed history."
                : "Follow-up recorded. Acknowledgement does not resolve the underlying exception.",
      );
      startRefresh(() => {
        if (kind === "SAVE_RUN" || kind === "REVIEW")
          router.push("/accounting/reconciliation?run=" + r.id + "#saved-reconciliation");
        else
          router.push(
            "/accounting/reconciliation?statement=" +
              r.id +
              (body.lineId
                ? "&line=" + encodeURIComponent(String(body.lineId)) + "#statement-match"
                : "#statement-evidence"),
          );
        router.refresh();
      });
    } catch {
      setMessage("Unable to save. Your draft is retained; retry when connected.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="billing-stack">
      <section className="card padded">
        <h2>Review differences before daily close</h2>
        <p>
          Reconcile recorded sources and receipt evidence. Unposted sources, unmatched statement
          rows, unknown stock costs and missing workflows stay explicit. Daily checks are saved
          evidence, not period locks, bank feeds or funds movement.
        </p>
        <div className="billing-actions">
          {(["RUN", "IMPORT", "MATCH"] as const).map((v) => (
            <button
              key={v}
              type="button"
              className="button secondary"
              disabled={locked}
              aria-pressed={mode === v}
              onClick={() => choose(v)}
            >
              {v === "RUN"
                ? "Reconcile / daily check"
                : v === "IMPORT"
                  ? "Import statement CSV"
                  : "Match statement rows"}
            </button>
          ))}
        </div>
      </section>
      {message && (
        <p role="status" className="notice">
          {message}
        </p>
      )}
      {mode === "RUN" && (
        <section className="card padded billing-stack">
          <h2>Capture reconciliation evidence</h2>
          <form
            key={epoch}
            className="billing-stack"
            onChange={changed}
            onSubmit={async (e) => {
              e.preventDefault();
              const d = new FormData(e.currentTarget);
              setBusy(true);
              setMessage("");
              try {
                setRunPreview(null);
                const r = await reconciliationPreviewAction({
                  from: String(d.get("from")),
                  through: String(d.get("through")),
                  kind: String(d.get("kind")),
                });
                if (r.ok) setRunPreview(r.preview);
                else setMessage(r.error);
              } catch {
                setMessage("Unable to preview reconciliation.");
              } finally {
                setBusy(false);
              }
            }}
          >
            <fieldset className="staff-fields" disabled={locked}>
              <div className="staff-time-fields">
                <label>
                  Reconciliation from
                  <input type="date" name="from" required defaultValue={w.today} />
                </label>
                <label>
                  Reconciliation through
                  <input type="date" name="through" required defaultValue={w.today} />
                </label>
                <label>
                  Check type
                  <select name="kind" aria-label="Check type">
                    <option value="DAY_CHECK">Daily check · one date</option>
                    <option value="RECONCILIATION">Period reconciliation</option>
                  </select>
                </label>
              </div>
              <p>
                Cutoff controls include prior history. Limit: 500 canonical transactions and 5,000
                component/stock records. Choose up to 366 days; oversized histories require a
                larger-source adapter.
              </p>
              <button className="button secondary">Preview reconciliation</button>
            </fieldset>
          </form>
          {runPreview && (
            <div id="reconciliation-preview" className="billing-stack">
              <Summary s={runPreview} />
              <p>
                {runPreview.exceptions.length} open items ·{" "}
                {runPreview.sourceChecks.filter((s) => s.state !== "POSTED").length}{" "}
                unposted/blocked/changed source groups
              </p>
              <details>
                <summary>Preview open items</summary>
                {runPreview.exceptions.slice(0, 20).map((e) => (
                  <p key={e.key}>
                    {e.code}: {e.message}
                  </p>
                ))}
                {runPreview.exceptions.length > 20 && (
                  <p>Save the reviewed snapshot to browse or export all open items.</p>
                )}
              </details>
              <form
                key={runPreview.fingerprint}
                className="billing-stack"
                onChange={() => setDirty(true)}
                onSubmit={(e) => {
                  e.preventDefault();
                  void save("SAVE_RUN", {
                    ...review(e.currentTarget),
                    from: runPreview.window.from,
                    through: runPreview.window.through,
                    kind: runPreview.kind,
                    previewFingerprint: runPreview.fingerprint,
                  });
                }}
              >
                <fieldset className="staff-fields" disabled={locked}>
                  <Review />
                  <button className="button primary">Save reviewed reconciliation</button>
                </fieldset>
              </form>
            </div>
          )}
        </section>
      )}
      {mode === "IMPORT" && (
        <section className="card padded billing-stack">
          <h2>Import manual statement evidence</h2>
          <p>
            Required CSV columns: transaction_id,date,description,amount. Use stable bank-export
            IDs, YYYY-MM-DD and signed USD decimals (deposits positive, withdrawals negative).
            Maximum 500 rows / 256 KiB. Opening + rows must equal closing.
          </p>
          <form
            key={epoch}
            className="billing-stack"
            onChange={changed}
            onSubmit={async (e) => {
              e.preventDefault();
              const d = new FormData(e.currentTarget),
                body = {
                  accountId: String(d.get("accountId")),
                  reference: String(d.get("reference")),
                  from: String(d.get("from")),
                  through: String(d.get("through")),
                  opening: String(d.get("opening")),
                  closing: String(d.get("closing")),
                  csv,
                };
              setBusy(true);
              setMessage("");
              try {
                setStatementPreview(null);
                const r = await statementPreviewAction(body);
                if (r.ok) {
                  setStatementPreview(r.preview);
                  setImportBody(body);
                } else setMessage(r.error);
              } catch {
                setMessage("Unable to preview statement.");
              } finally {
                setBusy(false);
              }
            }}
          >
            <fieldset className="staff-fields" disabled={locked}>
              <label>
                Statement asset account
                <select name="accountId" aria-label="Statement asset account" required>
                  <option value="">Choose an active asset account</option>
                  {w.accounts
                    .filter((a) => a.active)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.code} · {a.name}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Statement reference
                <input name="reference" required minLength={3} maxLength={100} />
              </label>
              <div className="staff-time-fields">
                <label>
                  Statement from
                  <input name="from" type="date" required defaultValue={w.today} />
                </label>
                <label>
                  Statement through
                  <input name="through" type="date" required defaultValue={w.today} />
                </label>
                <label>
                  Opening balance USD
                  <input name="opening" required defaultValue="0.00" />
                </label>
                <label>
                  Closing balance USD
                  <input name="closing" required />
                </label>
              </div>
              <label>
                CSV file
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    if (f.size > 262144) {
                      setMessage("CSV is limited to 256 KiB.");
                      return;
                    }
                    setCsv(await f.text());
                    changed();
                  }}
                />
              </label>
              <label>
                Statement CSV
                <textarea
                  aria-label="Statement CSV"
                  value={csv}
                  onChange={(e) => setCsv(e.target.value)}
                  required
                  rows={7}
                  maxLength={262144}
                  placeholder={
                    "transaction_id,date,description,amount\nBANK-001,2026-11-30,Deposit,100.00"
                  }
                />
              </label>
              <button className="button secondary">Preview statement import</button>
            </fieldset>
          </form>
          {statementPreview && importBody && (
            <div className="billing-stack">
              <h3>Review statement import</h3>
              <p>
                {statementPreview.rows.length} rows · Opening {money(statementPreview.openingMinor)}{" "}
                + change {money(statementPreview.changeMinor)} = closing{" "}
                {money(statementPreview.closingMinor)}
              </p>
              <p>
                {statementPreview.account.code} · {statementPreview.account.name} ·{" "}
                {statementPreview.from} through {statementPreview.through}
              </p>
              <details>
                <summary>Preview imported rows</summary>
                {statementPreview.rows.map((r) => (
                  <p key={r.transactionId}>
                    {r.transactionId} · {r.postedOn} · {r.description} · {money(r.amountMinor)}
                  </p>
                ))}
              </details>
              <form
                key={statementPreview.fingerprint}
                className="billing-stack"
                onChange={() => setDirty(true)}
                onSubmit={(e) => {
                  e.preventDefault();
                  void save("IMPORT", {
                    ...importBody,
                    ...review(e.currentTarget),
                    previewFingerprint: statementPreview.fingerprint,
                  });
                }}
              >
                <fieldset className="staff-fields" disabled={locked}>
                  <Review />
                  <button className="button primary">Import reviewed statement</button>
                </fieldset>
              </form>
            </div>
          )}
        </section>
      )}
      {statement && (
        <section className="card padded billing-stack" id="statement-evidence">
          <h2>Statement {statement.reference}</h2>
          <p>
            {statement.from} through {statement.through} · Opening {money(statement.openingMinor)} ·
            Closing {money(statement.closingMinor)} · {statement.rowCount} rows
          </p>
          <p>
            Imported {stamp(statement.createdAt)} by {statement.actorName}. Manual synthetic
            evidence; original row IDs and amounts cannot be edited.
          </p>
          {statement.rows.map((r) => (
            <article className="work-row" key={r.id}>
              <div className="inventory-position">
                <strong>
                  {r.transactionId} · {money(r.amountMinor)}
                </strong>
                <p>
                  {r.postedOn} · {r.description} · {r.matched ? "Matched" : "Unmatched"}
                </p>
                <Link
                  href={`/accounting/reconciliation?statement=${statement.id}&line=${r.id}#statement-match`}
                >
                  Review statement row
                </Link>
              </div>
            </article>
          ))}
          <Pager
            current={w.rowPage}
            total={statement.rowCount}
            label="Statement row pages"
            href={(n) => href({ rowPage: n })}
          />
        </section>
      )}
      {line && mode === "MATCH" && (
        <section className="card padded billing-stack" id="statement-match">
          <h2>Match {line.transactionId}</h2>
          <p>
            {line.postedOn} · {line.description} · {money(line.amountMinor)} · Match version{" "}
            {line.match?.version || 0}
          </p>
          {line.match?.active ? (
            <>
              <p>
                Matched by {line.match.actorName} · {stamp(line.match.updatedAt)} ·{" "}
                {line.match.journalLineIds.length} journal lines
              </p>
              <form
                key={epoch}
                className="billing-stack"
                onChange={() => setDirty(true)}
                onSubmit={(e) => {
                  e.preventDefault();
                  void save("UNMATCH", {
                    ...review(e.currentTarget),
                    lineId: line.id,
                    version: line.match!.version,
                  });
                }}
              >
                <fieldset className="staff-fields" disabled={locked}>
                  <Review />
                  <button className="button secondary">Release reviewed match</button>
                </fieldset>
              </form>
            </>
          ) : (
            <>
              <p>
                Select receipt-side journal lines in this account within 31 days. Exact-amount and
                nearby dates sort first; suggestions are not matches. Batch deposits may use
                multiple lines. Fees/partial receipts require their own source workflow.
              </p>
              <fieldset className="staff-fields" disabled={locked}>
                {line.candidates.map((c) => (
                  <label className="billing-check" key={c.id}>
                    <input
                      type="checkbox"
                      disabled={!!c.reservedBy}
                      checked={selectedIds.includes(c.id)}
                      onChange={(e) => {
                        setDirty(true);
                        setMatchPreview(null);
                        setSelectedIds((ids) =>
                          e.target.checked ? [...ids, c.id] : ids.filter((id) => id !== c.id),
                        );
                      }}
                    />
                    <span>
                      {money(c.amountMinor)} · {c.date} · {c.provenance} · {c.id}
                      {c.reservedBy ? " · already reserved" : ""}{" "}
                      <Link href={`/accounting?journal=${c.journalId}#accounting-journal`}>
                        Journal
                      </Link>
                    </span>
                  </label>
                ))}
              </fieldset>
              {!line.candidates.length && (
                <p>
                  No eligible receipt-side journal lines. Review source posting/account
                  configuration; do not substitute AR or allocation lines.
                </p>
              )}
              <p>{selectedIds.length} journal lines selected across candidate pages.</p>
              <nav className="billing-actions" aria-label="Receipt candidate pages">
                <span>
                  Page {w.candidatePage} · {line.candidateTotal} records
                </span>
                {w.candidatePage > 1 && (
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() =>
                      startRefresh(() =>
                        router.push(
                          href({ candidatePage: w.candidatePage - 1 }) + "#statement-match",
                          { scroll: false },
                        ),
                      )
                    }
                  >
                    Previous
                  </button>
                )}
                {w.candidatePage * 20 < line.candidateTotal && (
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() =>
                      startRefresh(() =>
                        router.push(
                          href({ candidatePage: w.candidatePage + 1 }) + "#statement-match",
                          { scroll: false },
                        ),
                      )
                    }
                  >
                    Next
                  </button>
                )}
              </nav>
              <button
                type="button"
                className="button secondary"
                disabled={locked || !selectedIds.length}
                onClick={async () => {
                  setBusy(true);
                  setMessage("");
                  try {
                    setMatchPreview(null);
                    const r = await statementMatchPreviewAction({
                      lineId: line.id,
                      version: line.match?.version || 0,
                      journalLineIds: selectedIds,
                    });
                    if (r.ok) setMatchPreview(r.preview);
                    else setMessage(r.error);
                  } catch {
                    setMessage("Unable to preview match.");
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Preview selected match
              </button>
              {matchPreview && matchPreview.lineId === line.id && (
                <div className="billing-stack">
                  <h3>Review exact-cent statement match</h3>
                  <p>
                    {money(matchPreview.amountMinor)} · {matchPreview.legs.length} journal lines ·
                    source provenance remains unchanged.
                  </p>
                  <form
                    key={matchPreview.fingerprint}
                    className="billing-stack"
                    onChange={() => setDirty(true)}
                    onSubmit={(e) => {
                      e.preventDefault();
                      void save("MATCH", {
                        ...review(e.currentTarget),
                        lineId: line.id,
                        version: matchPreview.version,
                        journalLineIds: matchPreview.legs.map((l) => l.id),
                        previewFingerprint: matchPreview.fingerprint,
                      });
                    }}
                  >
                    <fieldset className="staff-fields" disabled={locked}>
                      <Review />
                      <button className="button primary">Confirm reviewed statement match</button>
                    </fieldset>
                  </form>
                </div>
              )}
            </>
          )}
        </section>
      )}
      {run && (
        <section className="card padded billing-stack" id="saved-reconciliation">
          <span className="eyebrow">Saved evidence · Synthetic local data</span>
          <h2>
            {run.summary.kind === "DAY_CHECK" ? "Daily check" : "Reconciliation"} {run.id}
          </h2>
          <p>
            Captured {stamp(run.createdAt)} by {run.actorName} · {run.reason}
          </p>
          <Summary s={run.summary} />
          <a className="button secondary" href={`/api/accounting/reconciliations/${run.id}/export`}>
            Export saved exceptions CSV
          </a>
          <h3>Open items · {run.allExceptionTotal}</h3>
          <div className="billing-actions">
            <Link href={href({ code: "", exceptionPage: 1 })}>All open items</Link>
            {run.exceptionCodes.map((c) => (
              <Link key={c} href={href({ code: c, exceptionPage: 1 })}>
                {c.replaceAll("_", " ")}
              </Link>
            ))}
          </div>
          {run.exceptions.map((e) => (
            <article className="work-row" key={e.key}>
              <div className="inventory-position">
                <strong>
                  {e.code.replaceAll("_", " ")} · {e.severity.toLowerCase()}
                </strong>
                <p>{e.message}</p>
                <Link href={e.href}>Review underlying source</Link>
                {e.latestReview && (
                  <p>
                    Latest evidence-specific follow-up:{" "}
                    {e.latestReview.disposition.replaceAll("_", " ")} ·{" "}
                    {e.latestReview.assigneeName} · Due {e.latestReview.dueOn} ·{" "}
                    {e.latestReview.reason}. This does not clear the exception.
                  </p>
                )}
                <button
                  type="button"
                  className="button secondary"
                  disabled={locked}
                  onClick={() => {
                    if (choose("REVIEW")) setExceptionKey(e.key);
                  }}
                >
                  Assign follow-up {e.code}
                </button>
              </div>
            </article>
          ))}
          {!run.exceptions.length && (
            <p>No open items match this saved selection. Bank evidence may still be unavailable.</p>
          )}
          <Pager
            current={w.exceptionPage}
            total={run.exceptionTotal}
            label="Reconciliation exception pages"
            href={(n) => href({ exceptionPage: n })}
          />
          {mode === "REVIEW" && run.exceptions.some((e) => e.key === exceptionKey) && (
            <form
              key={epoch}
              className="billing-stack"
              onChange={() => setDirty(true)}
              onSubmit={(e) => {
                e.preventDefault();
                const d = new FormData(e.currentTarget),
                  item = run.exceptions.find((e) => e.key === exceptionKey)!;
                void save("REVIEW", {
                  ...review(e.currentTarget),
                  runId: run.id,
                  exceptionKey: item.key,
                  evidenceFingerprint: item.evidenceFingerprint,
                  disposition: String(d.get("disposition")),
                  assigneeId: String(d.get("assigneeId")),
                  dueOn: String(d.get("dueOn")),
                });
              }}
            >
              <h3>Record evidence-specific follow-up</h3>
              <fieldset className="staff-fields" disabled={locked}>
                <label>
                  Follow-up disposition
                  <select name="disposition" aria-label="Follow-up disposition">
                    <option value="FOLLOW_UP">Follow-up required</option>
                    <option value="TIMING_ACKNOWLEDGED">Timing difference acknowledged</option>
                  </select>
                </label>
                <label>
                  Follow-up owner
                  <select name="assigneeId" aria-label="Follow-up owner" required>
                    {w.administrators.map((a) => (
                      <option value={a.id} key={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Follow-up due date
                  <input type="date" name="dueOn" defaultValue={w.today} required />
                </label>
                <Review />
                <button className="button primary">Save exception follow-up</button>
              </fieldset>
            </form>
          )}
          <details>
            <summary>Source-to-journal coverage · {run.sourceTotal} transactions</summary>
            {run.sourceChecks.map((s) => (
              <article className="work-row" key={s.sourceKind + s.sourceId}>
                <div className="inventory-position">
                  <strong>
                    {s.sourceKind} · {s.state}
                  </strong>
                  <p>
                    {s.sourceDate} · Gross absolute component amount{" "}
                    {s.amountMinor === null ? "Unavailable" : money(s.amountMinor)} · {s.sourceId}
                  </p>
                  <Link href={s.href}>Inspect source / journal</Link>
                </div>
              </article>
            ))}
            <Pager
              current={w.sourcePage}
              total={run.sourceTotal}
              label="Reconciliation source pages"
              href={(n) => href({ sourcePage: n })}
            />
          </details>
        </section>
      )}
      <section className="card padded billing-stack">
        <h2>Imported statements · {w.statementTotal}</h2>
        {w.statements.map((s) => (
          <article className="work-row" key={s.id}>
            <div>
              <Link href={`/accounting/reconciliation?statement=${s.id}#statement-evidence`}>
                {s.reference}
              </Link>
              <p>
                {s.from} through {s.through} · {s.rowCount} rows · {stamp(s.createdAt)}
              </p>
            </div>
          </article>
        ))}
        <Pager
          current={w.statementPage}
          total={w.statementTotal}
          label="Imported statement pages"
          href={(n) => href({ statementPage: n })}
        />
      </section>
      <section className="card padded billing-stack">
        <h2>Saved checks · {w.runTotal}</h2>
        {w.runs.map((r) => (
          <article className="work-row" key={r.id}>
            <div>
              <Link href={`/accounting/reconciliation?run=${r.id}#saved-reconciliation`}>
                {r.kind.replaceAll("_", " ")} · {r.from} through {r.through}
              </Link>
              <p>
                {stamp(r.createdAt)} · {r.actorName}
              </p>
            </div>
          </article>
        ))}
        <Pager
          current={w.runPage}
          total={w.runTotal}
          label="Saved reconciliation pages"
          href={(n) => href({ runPage: n })}
        />
      </section>
    </div>
  );
}

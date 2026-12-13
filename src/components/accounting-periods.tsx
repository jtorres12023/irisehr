"use client";
import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { money } from "@/lib/billing/contract";
import type { AccountingPeriodsWorkspace as W } from "@/lib/accounting/period-workspace";
import type { PeriodPreview } from "@/lib/accounting/period-service";
import { periodAction, periodPreviewAction } from "@/app/period-actions";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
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
function Trial({
  accounts,
  totals,
}: {
  accounts: PeriodPreview["accounts"];
  totals: PeriodPreview["totals"];
}) {
  return (
    <div className="table-scroll">
      <table>
        <caption>Signed opening and closing balances · debit less credit · USD</caption>
        <thead>
          <tr>
            <th>Account</th>
            <th>Opening</th>
            <th>Period debits</th>
            <th>Period credits</th>
            <th>Closing</th>
          </tr>
        </thead>
        <tbody>
          {accounts.map((a) => (
            <tr key={a.id}>
              <td>
                {a.code} · {a.name}
              </td>
              <td>{money(a.openingMinor)}</td>
              <td>{money(a.debitMinor)}</td>
              <td>{money(a.creditMinor)}</td>
              <td>{money(a.closingMinor)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th>Trial controls</th>
            <td>{money(totals.openingMinor)}</td>
            <td>{money(totals.debitMinor)}</td>
            <td>{money(totals.creditMinor)}</td>
            <td>{money(totals.closingMinor)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
export function AccountingPeriods({ w }: { w: W }) {
  const router = useRouter(),
    [busy, start] = useTransition(),
    [error, setError] = useState(""),
    [dirty, setDirty] = useState(false),
    [preview, setPreview] = useState<PeriodPreview | null>(null),
    [ack, setAck] = useState<string[]>([]);
  const retry = useRef<{ fingerprint: string; key: string } | null>(null);
  useUnsavedPatientChanges(dirty);
  const selected = w.selected,
    capture = selected?.capture;
  function url(extra: Record<string, string | number>) {
    const q = new URLSearchParams();
    if (selected) q.set("period", selected.id);
    if (capture) q.set("capture", capture.id);
    for (const [k, v] of Object.entries(extra)) q.set(k, String(v));
    return "/accounting/periods?" + q;
  }
  function pager(key: string, current: number, total: number) {
    return (
      <nav className="billing-actions" aria-label={key}>
        <span>
          Page {current} · {total} records
        </span>
        {current > 1 && <Link href={url({ [key]: current - 1 })}>Previous</Link>}
        {current * 20 < total && <Link href={url({ [key]: current + 1 })}>Next</Link>}
      </nav>
    );
  }
  async function submit(kind: "CREATE" | "CAPTURE" | "REOPEN", data: Record<string, unknown>) {
    setError("");
    const fingerprint = JSON.stringify({ kind, data });
    if (retry.current?.fingerprint !== fingerprint)
      retry.current = { fingerprint, key: crypto.randomUUID() };
    const result = await periodAction(kind, { ...data, operationKey: retry.current.key });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    retry.current = null;
    setDirty(false);
    setPreview(null);
    setAck([]);
    router.push(
      kind === "CREATE"
        ? `/accounting/periods?period=${result.id}`
        : kind === "CAPTURE"
          ? `/accounting/periods?period=${selected!.id}&capture=${result.id}`
          : `/accounting/periods?period=${selected!.id}`,
    );
    router.refresh();
  }
  function reviewed(fd: FormData) {
    return { reason: String(fd.get("reason") || ""), reviewed: fd.get("reviewed") === "on" };
  }
  return (
    <>
      {error && (
        <p role="alert" className="notice">
          {error}
        </p>
      )}
      <section className="card padded">
        <h2>Accounting periods</h2>
        <p>
          Closed dates restrict financial source writes, journal posting and changes to statement
          matches. Captures retain their original evidence after reopening. Synthetic local
          accounting · {w.timezone}.
        </p>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Period</th>
                <th>Dates</th>
                <th>State</th>
              </tr>
            </thead>
            <tbody>
              {w.periods.map((p) => (
                <tr key={p.id}>
                  <td>
                    <Link
                      href={`/accounting/periods?period=${p.id}`}
                      aria-current={p.id === selected?.id ? "page" : undefined}
                    >
                      {p.name}
                    </Link>
                  </td>
                  <td>
                    {p.from} – {p.through}
                  </td>
                  <td>
                    {p.state} · v{p.version}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {pager("page", w.periodPage, w.total)}
        <details>
          <summary>Create a period</summary>
          <form
            className="billing-form"
            onChange={() => setDirty(true)}
            action={(fd) =>
              start(() =>
                submit("CREATE", {
                  ...reviewed(fd),
                  name: String(fd.get("name")),
                  from: String(fd.get("from")),
                  through: String(fd.get("through")),
                }),
              )
            }
          >
            <label>
              Period name
              <input name="name" required minLength={3} maxLength={100} />
            </label>
            <div className="billing-actions">
              <label>
                From
                <input type="date" name="from" defaultValue={w.defaultFrom} required />
              </label>
              <label>
                Through
                <input type="date" name="through" defaultValue={w.defaultThrough} required />
              </label>
            </div>
            <p>
              Dates and timezone stay fixed. Periods may span up to 366 days and cannot overlap.
            </p>
            <Review />
            <button disabled={busy}>Create period</button>
          </form>
        </details>
      </section>
      {selected && (
        <section className="card padded">
          <h2>{selected.name}</h2>
          <p>
            <strong>{selected.state}</strong> · version {selected.version} · {selected.from} through{" "}
            {selected.through} · {selected.timezone}
          </p>
          {selected.state === "OPEN" ? (
            <>
              <button
                className="button"
                disabled={busy}
                onClick={() =>
                  start(async () => {
                    setError("");
                    setPreview(null);
                    setAck([]);
                    const r = await periodPreviewAction({
                      periodId: selected.id,
                      version: selected.version,
                    });
                    if (r.ok) setPreview(r.preview);
                    else setError(r.error);
                  })
                }
              >
                Review fresh period evidence
              </button>
              {preview && (
                <div className="billing-stack">
                  <h3>Close review</h3>
                  <Trial accounts={preview.accounts} totals={preview.totals} />
                  <p>
                    Bank evidence: {preview.reconciliation.bankEvidence.replaceAll("_", " ")}.
                    Source cutoff balances use current posting and match coverage. This is synthetic
                    evidence.
                  </p>
                  <p>
                    Manual receipts {money(preview.reconciliation.period.manualMinor)} · portal
                    sandbox {money(preview.reconciliation.period.portalMinor)} · payer sandbox{" "}
                    {money(preview.reconciliation.period.payerMinor)} · noncash allocations{" "}
                    {money(preview.reconciliation.period.allocationMinor)}.
                  </p>
                  <h4>Close blockers ({preview.blockers.length})</h4>
                  {preview.blockers.length ? (
                    <ul>
                      {preview.blockers.map((e) => (
                        <li key={e.key}>
                          <Link href={e.href}>{e.code.replaceAll("_", " ")}</Link> · {e.message}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>No source or journal integrity blockers found.</p>
                  )}
                  <form
                    key={preview.fingerprint}
                    className="billing-form"
                    onChange={() => setDirty(true)}
                    action={(fd) => {
                      const kind = String(fd.get("captureKind"));
                      start(() =>
                        submit("CAPTURE", {
                          ...reviewed(fd),
                          periodId: selected.id,
                          version: selected.version,
                          kind,
                          previewFingerprint: preview.fingerprint,
                          acknowledgedExceptionKeys: ack,
                        }),
                      );
                    }}
                  >
                    <h4>Items requiring acknowledgement ({preview.waivableItems.length})</h4>
                    <p>
                      Acknowledgement preserves these unresolved items in the capture; it does not
                      resolve them.
                    </p>
                    {preview.waivableItems.map((e) => (
                      <label className="billing-check" key={e.key}>
                        <input
                          type="checkbox"
                          checked={ack.includes(e.key)}
                          onChange={(event) =>
                            setAck((old) =>
                              event.target.checked
                                ? [...old, e.key]
                                : old.filter((k) => k !== e.key),
                            )
                          }
                        />
                        {e.code.replaceAll("_", " ")} · {e.message}
                      </label>
                    ))}
                    <Review />
                    <div className="billing-actions">
                      <button
                        disabled={busy}
                        name="captureKind"
                        value="SNAPSHOT"
                        className="button secondary"
                      >
                        Save open snapshot
                      </button>
                      <button
                        name="captureKind"
                        value="CLOSE"
                        disabled={
                          busy ||
                          !!preview.blockers.length ||
                          ack.length !== preview.waivableItems.length
                        }
                      >
                        Close period
                      </button>
                    </div>
                    <p>
                      Closing requires elapsed dates and all disclosed items acknowledged. An open
                      snapshot can retain blockers for follow-up.
                    </p>
                  </form>
                </div>
              )}
            </>
          ) : (
            <details>
              <summary>Reopen for corrections</summary>
              <p>
                Reopening permits changes to these dates. Prior captures and exports remain fixed.
                Prefer a dated correction through the original billing or inventory workflow when
                appropriate.
              </p>
              <form
                className="billing-form"
                onChange={() => setDirty(true)}
                action={(fd) =>
                  start(() =>
                    submit("REOPEN", {
                      ...reviewed(fd),
                      periodId: selected.id,
                      version: selected.version,
                    }),
                  )
                }
              >
                <Review />
                <button disabled={busy}>Reopen period</button>
              </form>
            </details>
          )}
        </section>
      )}
      {capture && (
        <section className="card padded">
          <h2>Frozen capture</h2>
          <p>
            <strong>{capture.closeStatus.replaceAll("_", " ")}</strong> · captured{" "}
            {capture.createdAt} by {capture.actorName} · event v{capture.version}
          </p>
          <p>{capture.reason}</p>
          <div className="billing-actions">
            {["bundle", "summary", "trial", "journals", "sources", "bank", "exceptions"].map(
              (kind) => (
                <a
                  className="button secondary"
                  key={kind}
                  href={`/api/accounting/periods/${capture.id}/export?kind=${kind}`}
                >
                  {kind === "bundle" ? "Download ZIP bundle" : `${kind} CSV`}
                </a>
              ),
            )}
          </div>
          <Trial accounts={capture.accounts} totals={capture.totals} />
          <p>
            Bank evidence at capture: {capture.bankEvidence.replaceAll("_", " ")} ·{" "}
            {capture.acknowledgedKeys.length} acknowledged items.
          </p>
          <details>
            <summary>Preserved open items ({capture.exceptions.length})</summary>
            <ul>
              {capture.exceptions.map((e) => (
                <li key={e.key}>
                  <Link href={e.href}>{e.code}</Link> · {e.message}{" "}
                  {capture.acknowledgedKeys.includes(e.key) && "· acknowledged at capture"}
                </li>
              ))}
            </ul>
          </details>
          <details>
            <summary>Journal lines ({capture.lineTotal})</summary>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Account at posting</th>
                    <th>Debit</th>
                    <th>Credit</th>
                    <th>Source / original line</th>
                  </tr>
                </thead>
                <tbody>
                  {capture.lines.map((l) => (
                    <tr key={l.id}>
                      <td>
                        {l.accountSnapshot.code} · {l.accountSnapshot.name}
                      </td>
                      <td>{money(l.debitMinor)}</td>
                      <td>{money(l.creditMinor)}</td>
                      <td>
                        {l.sourceKind} · {l.sourceId}
                        {l.originalLineId && ` / ${l.originalLineId}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {pager("linePage", w.linePage, capture.lineTotal)}
          </details>
          <details>
            <summary>Source evidence ({capture.sourceTotal})</summary>
            {capture.sources.map((s) => (
              <p key={s.id}>
                <Link href={s.href}>
                  {s.sourceKind} · {s.sourceId}
                </Link>{" "}
                · recorded {s.recordedAt}
              </p>
            ))}
            {pager("sourcePage", w.sourcePage, capture.sourceTotal)}
          </details>
          <details>
            <summary>Statement evidence ({capture.bankTotal})</summary>
            {capture.bankRows.map((r) => (
              <p key={r.id}>
                {r.postedOn} · {r.transactionId} · {r.description} · {money(r.amountMinor)}
              </p>
            ))}
            {pager("bankPage", w.bankPage, capture.bankTotal)}
          </details>
          <details>
            <summary>
              Later correction trail · current information ({capture.laterCorrections.length})
            </summary>
            <p>
              Journals recorded on later accounting dates that reference captured lines or their
              original invoice family. This list is live and is excluded from the frozen export.
            </p>
            {capture.laterCorrections.map((j) => (
              <p key={j.id}>
                <Link href={`/accounting?journal=${j.id}`}>
                  {j.sourceDate} · {j.id}
                </Link>{" "}
                · {j.actorName} · {j.reason}
              </p>
            ))}
          </details>
        </section>
      )}
      {selected && (
        <section className="card padded">
          <h2>Period history</h2>
          {selected.events.map((e) => (
            <p key={e.id}>
              {["CLOSE", "SNAPSHOT"].includes(e.kind) ? (
                <Link href={url({ capture: e.id, eventPage: w.eventPage })}>
                  {e.kind} · v{e.version}
                </Link>
              ) : (
                <strong>
                  {e.kind} · v{e.version}
                </strong>
              )}{" "}
              · {e.createdAt} · {e.actorName}
              <br />
              {e.reason}
            </p>
          ))}
          {pager("eventPage", w.eventPage, selected.eventTotal)}
        </section>
      )}
    </>
  );
}

"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { formatInTimeZone } from "date-fns-tz";
import { money } from "@/lib/billing/contract";
import { accountKinds } from "@/lib/accounting/contract";
import { demoAccounts, mappingRules } from "@/lib/accounting/definitions";
import type { AccountingWorkspace as W, AccountingPreview } from "@/lib/accounting/service";
import { accountingAction, accountingPreviewAction } from "@/app/accounting-actions";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
type Account = W["accounts"][number];
function Review({ label = "I reviewed this accounting change" }: { label?: string }) {
  return (
    <label className="billing-check">
      <input type="checkbox" name="reviewed" required />
      {label}
    </label>
  );
}
function Reason({ label = "Reason" }: { label?: string }) {
  return (
    <label>
      {label}
      <input name="reason" minLength={3} maxLength={1000} required />
    </label>
  );
}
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
function Lines({
  lines,
}: {
  lines: {
    account: { code: string; name: string };
    debitMinor: number;
    creditMinor: number;
    mappingVersion: number | null;
    sourceKind: string;
    sourceId: string;
    originalLineId: string | null;
  }[];
}) {
  return (
    <div className="billing-stack">
      {lines.map((l, i) => (
        <article className="work-row" key={i}>
          <div className="inventory-position">
            <strong>
              {l.account.code} · {l.account.name}
            </strong>
            <p>
              Debit {money(l.debitMinor)} · Credit {money(l.creditMinor)}
            </p>
            <small>
              Mapping revision {l.mappingVersion} · {l.sourceKind} · {l.sourceId}
              {l.originalLineId ? ` · Reverses line ${l.originalLineId}` : ""}
            </small>
          </div>
        </article>
      ))}
    </div>
  );
}
export function AccountingWorkspace({ w }: { w: W }) {
  const router = useRouter(),
    [dirty, setDirty] = useState(false),
    [editor, setEditor] = useState<string | null>(null),
    [epoch, setEpoch] = useState(0),
    [busy, setBusy] = useState(false),
    [refreshing, startRefresh] = useTransition(),
    [message, setMessage] = useState(""),
    [account, setAccount] = useState<Account | null>(null),
    [mapping, setMapping] = useState(w.mappings[0]?.id || ""),
    [preview, setPreview] = useState<AccountingPreview | null>(null),
    [previewReview, setPreviewReview] = useState(false),
    retry = useRef({ body: "", key: "" });
  useUnsavedPatientChanges(dirty);
  useEffect(() => {
    if (!w.focusedSourceId) return;
    let cancelled = false;
    setBusy(true);
    void accountingPreviewAction({ sourceKind: w.sourceKind, sourceId: w.focusedSourceId })
      .then((r) => {
        if (cancelled) return;
        if (r.ok) setPreview(r.preview);
        else setMessage(r.error);
      })
      .catch(() => {
        if (!cancelled) setMessage("Unable to load the source preview.");
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [w.focusedSourceId, w.sourceKind]);
  useEffect(() => {
    if (preview) {
      document.getElementById("accounting-preview")?.scrollIntoView({ block: "start" });
      document.getElementById("accounting-preview-heading")?.focus();
    }
  }, [preview]);
  const markDirty = (kind: string) => {
    setDirty(true);
    setEditor(kind);
  };
  const blocked = (kind: string) => busy || refreshing || (!!editor && editor !== kind);
  const clearDraft = () => {
    setDirty(false);
    setPreviewReview(false);
    setEditor(null);
    setEpoch((n) => n + 1);
  };

  const rule = w.mappings.find((m) => m.id === mapping),
    selected = w.selected;
  const stamp = (v: string) => formatInTimeZone(new Date(v), w.timezone, "MMM d, yyyy h:mm a zzz");
  function href(patch: Record<string, string | number>) {
    const q = new URLSearchParams({
      from: w.from,
      through: w.through,
      kind: w.sourceKind,
      sourcePage: String(w.sourcePage),
      journalPage: String(w.journalPage),
      mappingPage: String(w.mappingPage),
      operationPage: String(w.operationPage),
      ...(selected ? { journal: selected.id } : {}),
    });
    for (const [k, v] of Object.entries(patch)) q.set(k, String(v));
    return "/accounting?" + q;
  }
  async function submit(
    kind: "INITIALIZE" | "ACCOUNT" | "MAPPING" | "POST",
    data: Record<string, unknown>,
  ) {
    const body = JSON.stringify({ kind, data });
    if (retry.current.body !== body) retry.current = { body, key: crypto.randomUUID() };
    setBusy(true);
    setMessage("");
    try {
      const r = await accountingAction(kind, { ...data, operationKey: retry.current.key });
      if (!r.ok) {
        setMessage(r.error);
        return;
      }
      retry.current = { body: "", key: "" };
      clearDraft();
      if (kind === "ACCOUNT") setAccount(null);
      setPreview(null);
      setPreviewReview(false);
      setMessage(
        kind === "POST"
          ? "Balanced journal posted. Source and mapping evidence is preserved."
          : "Accounting change saved with attributed history.",
      );
      startRefresh(() => {
        if (kind === "POST") router.push(href({ journal: r.id }) + "#accounting-journal");
        else router.refresh();
      });
    } catch {
      setMessage("Unable to save. Your draft is kept; retry when connected.");
    } finally {
      setBusy(false);
    }
  }
  const data = (form: HTMLFormElement) => {
    const d = new FormData(form);
    return { reason: String(d.get("reason") || ""), reviewed: d.has("reviewed") };
  };
  return (
    <div className="billing-stack">
      <section className="card padded">
        <h2>Source-backed accounting · USD</h2>
        <p>
          Synthetic local data. Recorded receipt clearing is unverified; bank settlement is
          unavailable. Patient credit and allocation remain distinct. Purchase receipt costs await
          valuation policy.
        </p>
        <p>
          Review each preview before posting. Posted journals are immutable; later mapping revisions
          apply to new postings. Source corrections reverse their original posted accounts.
        </p>
      </section>
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      {!w.accounts.length && (
        <section className="card padded">
          <h2>Set up this practice</h2>
          <p>
            Review the demo USD chart and source mappings before adopting them. This creates
            configuration only; no financial source is posted automatically.
          </p>
          <details>
            <summary>Review demo accounts and mappings</summary>
            {demoAccounts.map((a) => (
              <p key={a.code}>
                {a.code} · {a.name} · {a.kind}
              </p>
            ))}
            {mappingRules.map((m) => (
              <p key={m.id}>
                <strong>{m.label}</strong> · Debit {m.debit} / credit {m.credit}
                <br />
                {m.meaning}
              </p>
            ))}
          </details>
          <form
            key={epoch}
            className="billing-stack"
            onChange={() => markDirty("INITIALIZE")}
            onSubmit={(e) => {
              e.preventDefault();
              void submit("INITIALIZE", data(e.currentTarget));
            }}
          >
            <fieldset className="staff-fields" disabled={blocked("INITIALIZE")}>
              <Reason />
              <Review label="I reviewed and adopt the demo accounts and mappings" />
              <button className="button primary">Adopt reviewed demo setup</button>
            </fieldset>
          </form>
        </section>
      )}
      {selected && (
        <section className="card padded billing-stack" id="accounting-journal">
          <span className="eyebrow">Posted · Immutable · Synthetic local data</span>
          <h2>Journal {selected.id}</h2>
          <p>
            Source day {selected.sourceDate} · {selected.timezone} · Posted{" "}
            {stamp(selected.createdAt)} by {selected.actorName}
          </p>
          <p>
            Debit {money(selected.debitMinor)} · Credit {money(selected.creditMinor)} · Difference{" "}
            {money(selected.debitMinor - selected.creditMinor)}
          </p>
          <p>{selected.reason}</p>
          <Lines lines={selected.lines} />
          <details>
            <summary>Preserved source evidence · {selected.sources.length} records</summary>
            <p>
              Source schema versions, recording times and fingerprints are frozen. Links open
              current authorized records.
            </p>
            {selected.sources.map((s) => (
              <article key={s.id} className="work-row">
                <div className="inventory-position">
                  <Link href={s.href}>
                    {s.sourceKind} · {s.sourceId}
                  </Link>
                  <p>{stamp(s.recordedAt)}</p>
                  <small>Fingerprint {s.fingerprint}</small>
                  <pre className="accounting-evidence">{JSON.stringify(s.snapshot, null, 2)}</pre>
                </div>
              </article>
            ))}
          </details>
        </section>
      )}
      <section className="card padded billing-stack" id="accounting-sources">
        <h2>Review source transactions</h2>
        <p>
          Source dates use canonical transaction recording time in {w.timezone}. Each billing
          transaction includes all its recorded entries and allocations. Purchase receipts include
          all recorded receipt lines. Sources paginate oldest first; posted journals do not
          disappear when dates change.
        </p>
        <form
          method="get"
          className="staff-time-fields"
          onSubmit={(e) => {
            e.preventDefault();
            if (
              dirty &&
              !window.confirm("Discard unsaved accounting changes and change source dates?")
            )
              return;
            const q = new URLSearchParams();
            new FormData(e.currentTarget).forEach((v, k) => q.set(k, String(v)));
            clearDraft();
            setPreview(null);
            startRefresh(() => router.push("/accounting?" + q));
          }}
        >
          <label>
            Source from clinic date
            <input type="date" name="from" defaultValue={w.from} required />
          </label>
          <label>
            Source through clinic date
            <input type="date" name="through" defaultValue={w.through} required />
          </label>
          <label>
            Accounting source type
            <select aria-label="Accounting source type" name="kind" defaultValue={w.sourceKind}>
              <option value="BILLING_OPERATION">Billing transactions</option>
              <option value="INVENTORY_RECEIPT">Purchase receipts</option>
              <option value="OPTICAL_EVENT">Optical delivery costs / returns</option>
            </select>
          </label>
          <button className="button secondary" disabled={busy || refreshing}>
            Find sources
          </button>
        </form>
        <p>
          Physical openings, stock counts, returns without supplier credit, bank settlement, payroll
          and supplier payments have no monetary adapter in this phase. They are not zero-value
          journal entries.
        </p>
        {w.sources.map((s) => (
          <article className="work-row" key={s.id}>
            <div className="inventory-position">
              <strong>
                {s.kind} · {s.id}
              </strong>
              <p>
                {stamp(s.createdAt)} · {s.journalId ? "Posted" : "Not posted"}
              </p>
              {s.journalId ? (
                <Link href={href({ journal: s.journalId }) + "#accounting-journal"}>
                  Open posted journal
                </Link>
              ) : (
                <button
                  type="button"
                  className="button secondary"
                  aria-label={`Preview source ${s.id}`}
                  disabled={busy || refreshing}
                  onClick={async () => {
                    if (
                      dirty &&
                      !window.confirm("Discard unsaved accounting changes and preview this source?")
                    )
                      return;
                    clearDraft();
                    setBusy(true);
                    setMessage("");
                    setPreview(null);
                    setPreviewReview(false);
                    try {
                      const r = await accountingPreviewAction({
                        sourceKind: w.sourceKind,
                        sourceId: s.id,
                      });
                      if (r.ok) setPreview(r.preview);
                      else setMessage(r.error);
                    } catch {
                      setMessage("Unable to load a preview. Retry when connected.");
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Preview journal
                </button>
              )}
            </div>
          </article>
        ))}
        {!w.sources.length && <p>No monetary source transactions in these clinic dates.</p>}
        <Pager
          current={w.sourcePage}
          total={w.sourceTotal}
          label="Accounting source pages"
          href={(n) => href({ sourcePage: n })}
        />
      </section>
      {preview && (
        <section className="card padded billing-stack" id="accounting-preview">
          <h2 id="accounting-preview-heading" tabIndex={-1}>
            Review journal preview
          </h2>
          <p>
            {preview.sourceKind} · {preview.sourceId} · Source day {preview.sourceDate} ·{" "}
            {preview.timezone}
          </p>
          <p>
            Debit {money(preview.debitMinor)} · Credit {money(preview.creditMinor)} · Difference{" "}
            {money(preview.debitMinor - preview.creditMinor)}
          </p>
          <Lines lines={preview.lines} />
          <details>
            <summary>Preview source evidence · {preview.evidence.length} records</summary>
            {preview.evidence.map((s) => (
              <p key={s.sourceKind + s.sourceId}>
                <Link href={s.href}>
                  {s.sourceKind} · {s.sourceId}
                </Link>{" "}
                · {String(s.snapshot.provenance || "Source transaction")} · Version{" "}
                {String(s.snapshot.sourceSchemaVersion)}
              </p>
            ))}
          </details>
          {preview.existingJournalId && (
            <Link href={href({ journal: preview.existingJournalId }) + "#accounting-journal"}>
              Open existing journal
            </Link>
          )}
          {preview.issues.map((i) => (
            <p className="notice" role="alert" key={i}>
              {i}
            </p>
          ))}
          <form
            key={epoch}
            className="billing-stack"
            onChange={() => markDirty("POST")}
            onSubmit={(e) => {
              e.preventDefault();
              void submit("POST", {
                ...data(e.currentTarget),
                sourceKind: preview.sourceKind,
                sourceId: preview.sourceId,
                previewFingerprint: preview.fingerprint,
              });
            }}
          >
            <fieldset
              className="staff-fields"
              disabled={blocked("POST") || !!preview.issues.length}
            >
              <Reason label="Posting reason" />
              <label className="billing-check">
                <input
                  name="reviewed"
                  type="checkbox"
                  checked={previewReview}
                  onChange={(e) => setPreviewReview(e.target.checked)}
                  required
                />
                I reviewed source evidence, account mapping revisions and balanced journal lines
              </label>
              <button className="button primary" disabled={!previewReview}>
                Post reviewed journal
              </button>
            </fieldset>
          </form>
        </section>
      )}
      {w.accounts.length > 0 && (
        <>
          <section className="card padded billing-stack">
            <details>
              <summary>Chart of accounts · {w.accounts.length} accounts</summary>
              <p>
                Codes and types are fixed. Deactivation blocks new mapped postings; source
                corrections retain original accounts. This chart is shared by practice
                administrators.
              </p>
              <div className="billing-actions">
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => {
                    if (dirty && !window.confirm("Discard unsaved changes?")) return;
                    setAccount(null);
                    clearDraft();
                  }}
                >
                  New account
                </button>
                {w.accounts.map((a) => (
                  <button
                    type="button"
                    className="button secondary"
                    key={a.id}
                    onClick={() => {
                      if (dirty && !window.confirm("Discard unsaved changes?")) return;
                      setAccount(a);
                      clearDraft();
                    }}
                  >
                    {a.code} · {a.name}
                    {a.active ? "" : " (inactive)"}
                  </button>
                ))}
              </div>
              <form
                key={epoch + ":" + (account ? account.id + ":" + account.version : "new-account")}
                className="billing-stack"
                onChange={() => markDirty("ACCOUNT")}
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  void submit("ACCOUNT", {
                    ...data(e.currentTarget),
                    id: account?.id || "",
                    version: account?.version || 0,
                    code: String(f.get("code")),
                    name: String(f.get("name")),
                    kind: String(f.get("kind")),
                    active: f.has("active"),
                  });
                }}
              >
                <fieldset className="staff-fields" disabled={blocked("ACCOUNT")}>
                  <h3>{account ? "Edit account" : "New account"}</h3>
                  <label>
                    Account code
                    <input
                      name="code"
                      required
                      pattern="[A-Z0-9][A-Z0-9-]{1,19}"
                      defaultValue={account?.code || ""}
                      readOnly={!!account}
                    />
                  </label>
                  <label>
                    Account name
                    <input
                      name="name"
                      minLength={2}
                      maxLength={120}
                      required
                      defaultValue={account?.name || ""}
                    />
                  </label>
                  <label>
                    Account type
                    <select
                      name="kind"
                      aria-label="Account type"
                      defaultValue={account?.kind || "ASSET"}
                      disabled={!!account}
                    >
                      {accountKinds.map((k) => (
                        <option key={k}>{k}</option>
                      ))}
                    </select>
                  </label>
                  {account && <input type="hidden" name="kind" value={account.kind} />}
                  <label className="billing-check">
                    <input name="active" type="checkbox" defaultChecked={account?.active ?? true} />
                    Active account
                  </label>
                  <Reason />
                  <Review />
                  <button className="button primary">Save reviewed account</button>
                </fieldset>
              </form>
            </details>
          </section>
          <section className="card padded billing-stack">
            <details>
              <summary>Source-to-account mappings</summary>
              <p>
                Displayed debit/credit directions are positive effects; signed reductions swap
                sides. Revisions are append-only. Existing journals keep their original mapping
                revision and account snapshots.
              </p>
              <label>
                Source mapping
                <select
                  aria-label="Source mapping"
                  value={mapping}
                  onChange={(e) => {
                    if (dirty && !window.confirm("Discard unsaved changes?")) return;
                    setMapping(e.target.value);
                    clearDraft();
                  }}
                >
                  {w.mappings.map((m) => (
                    <option value={m.id} key={m.id}>
                      {m.label} · revision {m.current?.version || "not configured"}
                    </option>
                  ))}
                </select>
              </label>
              {rule && (
                <form
                  key={epoch + ":" + rule.id + ":" + rule.current?.version}
                  className="billing-stack"
                  onChange={() => markDirty("MAPPING")}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    void submit("MAPPING", {
                      ...data(e.currentTarget),
                      sourceClass: rule.id,
                      version: rule.current?.version || 0,
                      debitAccountId: String(f.get("debit")),
                      creditAccountId: String(f.get("credit")),
                    });
                  }}
                >
                  <p>{rule.meaning}</p>
                  <fieldset className="staff-fields" disabled={blocked("MAPPING")}>
                    {(["debit", "credit"] as const).map((side) => (
                      <label key={side}>
                        {side === "debit" ? "Debit account" : "Credit account"}
                        <select
                          name={side}
                          aria-label={side === "debit" ? "Debit account" : "Credit account"}
                          required
                          defaultValue={
                            rule.current?.[
                              side === "debit" ? "debitAccountId" : "creditAccountId"
                            ] || ""
                          }
                        >
                          <option value="">
                            Choose active{" "}
                            {rule[side === "debit" ? "debitKinds" : "creditKinds"].join(" / ")}{" "}
                            account
                          </option>
                          {w.accounts
                            .filter(
                              (a) =>
                                a.active &&
                                rule[side === "debit" ? "debitKinds" : "creditKinds"].includes(
                                  a.kind as never,
                                ),
                            )
                            .map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.code} · {a.name}
                              </option>
                            ))}
                        </select>
                      </label>
                    ))}
                    <Reason />
                    <Review />
                    <button className="button primary">Save mapping revision</button>
                  </fieldset>
                </form>
              )}
              <details>
                <summary>Preserved mapping revisions · {w.mappingTotal} records</summary>
                {w.mappingHistory.map((m) => (
                  <article className="work-row" key={m.id}>
                    <div className="inventory-position">
                      <strong>
                        {m.sourceClass} · revision {m.version}
                      </strong>
                      <p>
                        {stamp(m.createdAt)} · {m.actorName} · {m.reason}
                      </p>
                      <pre className="accounting-evidence">
                        {JSON.stringify(m.accountSnapshot, null, 2)}
                      </pre>
                    </div>
                  </article>
                ))}
                <Pager
                  current={w.mappingPage}
                  total={w.mappingTotal}
                  label="Mapping revision pages"
                  href={(n) => href({ mappingPage: n })}
                />
              </details>
            </details>
          </section>
        </>
      )}
      <section className="card padded billing-stack">
        <h2>Posted journals · {w.journalTotal}</h2>
        {w.journals.map((j) => (
          <article className="work-row" key={j.id}>
            <div className="inventory-position">
              <Link href={href({ journal: j.id }) + "#accounting-journal"}>{j.id}</Link>
              <p>
                {j.sourceKind} · Source day {j.sourceDate} · Debit / credit {money(j.debitMinor)}
              </p>
              <small>
                {stamp(j.createdAt)} · {j.actorName}
              </small>
            </div>
          </article>
        ))}
        {!w.journals.length && <p>No posted journals yet.</p>}
        <Pager
          current={w.journalPage}
          total={w.journalTotal}
          label="Posted journal pages"
          href={(n) => href({ journalPage: n })}
        />
      </section>
      <section className="card padded">
        <details>
          <summary>Accounting change history · {w.operationTotal}</summary>
          {w.operations.map((o) => (
            <article className="work-row" key={o.id}>
              <div>
                <strong>{o.kind.replaceAll("_", " ")}</strong>
                <p>
                  {stamp(o.createdAt)} · {o.actorName} · {o.reason}
                </p>
              </div>
            </article>
          ))}
          <Pager
            current={w.operationPage}
            total={w.operationTotal}
            label="Accounting change pages"
            href={(n) => href({ operationPage: n })}
          />
        </details>
      </section>
    </div>
  );
}

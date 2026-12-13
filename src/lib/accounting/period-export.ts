import { createHash } from "node:crypto";
import { zipSync, strToU8 } from "fflate";
import { authorize, audit, type Context } from "../auth";
import { inPractice } from "../db";
import { moneyInput } from "../billing/contract";
import { access } from "./service";
import { readPeriodCapture } from "./period-service";
type Value = string | number | null | { decimal: string };
const decimal = (n: number | null) => (n === null ? null : { decimal: moneyInput(n) });
function cell(value: Value) {
  if (value !== null && typeof value === "object") {
    if (!/^-?\d+\.\d{2}$/.test(value.decimal)) throw new Error("Invalid exact-cent export value.");
    return '"' + value.decimal + '"';
  }
  const s = value === null ? "" : String(value),
    safe = typeof value === "string" && /^[\s]*[=+\-@\t\r]/.test(s) ? "'" + s : s;
  return '"' + safe.replaceAll('"', '""') + '"';
}
const csv = (headers: string[], rows: Value[][]) =>
  [headers, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
export async function exportAccountingPeriod(ctx: Context, id: string, kind: string) {
  await authorize(ctx, "accounting");
  if (!["bundle", "summary", "trial", "journals", "sources", "bank", "exceptions"].includes(kind))
    throw new Error("Choose an available frozen accounting export.");
  return inPractice(ctx.practiceId, async (tx) => {
    await access(tx, ctx);
    const { event, p } = await readPeriodCapture(tx, ctx, id),
      head = [
        "capture_id",
        "capture_kind",
        "capture_version",
        "reviewed_period_version",
        "period_id",
        "period_name",
        "from",
        "through",
        "timezone",
        "captured_at",
        "captured_by",
        "practice_id",
        "practice_name",
        "data_mode",
        "close_status",
      ],
      meta: Value[] = [
        event.id,
        event.kind,
        event.version,
        p.period.reviewedVersion,
        p.period.id,
        p.period.name,
        p.period.from,
        p.period.through,
        p.period.timezone,
        event.createdAt.toISOString(),
        event.actorName,
        p.practiceId,
        p.practiceName,
        p.mode,
        p.closeStatus,
      ];
    const file = (h: string[], rows: Value[][]) =>
      csv(
        [...head, ...h],
        rows.map((r) => [...meta, ...r]),
      );
    const s = p.reconciliation;
    const exceptions = [
      ...s.exceptions,
      ...p.blockers.filter((b) => !s.exceptions.some((e) => e.key === b.key)),
    ];
    const files: Record<string, string> = {
      "summary.csv": file(
        [
          "opening_signed_trial_minor",
          "activity_debit_minor",
          "activity_credit_minor",
          "closing_signed_trial_minor",
          "patient_receivable_minor",
          "insurance_receivable_minor",
          "unapplied_credit_minor",
          "source_journal_net_difference_minor",
          "manual_receipt_minor",
          "portal_sandbox_receipt_minor",
          "payer_sandbox_receipt_minor",
          "unclassified_receipt_minor",
          "allocation_minor",
          "gross_purchase_cost_minor",
          "statement_matched_minor",
          "bank_evidence",
          "open_item_count",
          "acknowledged_item_count",
          "source_fingerprint",
        ],
        [
          [
            p.totals.openingMinor,
            p.totals.debitMinor,
            p.totals.creditMinor,
            p.totals.closingMinor,
            s.sourceBalance?.patientMinor ?? null,
            s.sourceBalance?.insuranceMinor ?? null,
            s.sourceBalance?.creditMinor ?? null,
            s.differences?.netMinor ?? null,
            s.period.manualMinor,
            s.period.portalMinor,
            s.period.payerMinor,
            s.period.unclassifiedMinor,
            s.period.allocationMinor,
            s.period.purchaseMinor,
            s.period.statementMatchedMinor,
            s.bankEvidence,
            exceptions.length,
            p.acknowledgedExceptionKeys.length,
            p.fingerprint,
          ],
        ],
      ),
      "trial-balance.csv": file(
        [
          "account_id",
          "account_code",
          "account_name",
          "account_kind",
          "label_version",
          "opening_signed_minor",
          "activity_debit_minor",
          "activity_credit_minor",
          "closing_signed_minor",
          "opening_signed_decimal",
          "activity_debit_decimal",
          "activity_credit_decimal",
          "closing_signed_decimal",
        ],
        p.accounts.map((a) => [
          a.id,
          a.code,
          a.name,
          a.kind,
          a.version,
          a.openingMinor,
          a.debitMinor,
          a.creditMinor,
          a.closingMinor,
          decimal(a.openingMinor),
          decimal(a.debitMinor),
          decimal(a.creditMinor),
          decimal(a.closingMinor),
        ]),
      ),
      "journal-lines.csv": file(
        [
          "source_bucket",
          "journal_id",
          "journal_source_kind",
          "journal_source_id",
          "accounting_date",
          "journal_recorded_at",
          "journal_actor",
          "journal_reason",
          "line_id",
          "ordinal",
          "account_id",
          "account_code",
          "original_account_name",
          "account_kind",
          "account_version",
          "debit_minor",
          "credit_minor",
          "debit_decimal",
          "credit_decimal",
          "mapping_id",
          "mapping_revision",
          "source_kind",
          "source_id",
          "original_line_id",
        ],
        p.lines.map((l) => {
          const j = p.journals.find((j) => j.id === l.journalId)!;
          return [
            j.sourceDate < p.period.from ? "OPENING" : "ACTIVITY",
            j.id,
            j.sourceKind,
            j.sourceId,
            j.sourceDate,
            j.createdAt,
            j.actorName,
            j.reason,
            l.id,
            l.ordinal,
            l.accountId,
            l.accountSnapshot.code,
            l.accountSnapshot.name,
            l.accountSnapshot.kind,
            l.accountSnapshot.version,
            l.debitMinor,
            l.creditMinor,
            decimal(l.debitMinor),
            decimal(l.creditMinor),
            l.mappingId,
            l.mappingVersion,
            l.sourceKind,
            l.sourceId,
            l.originalLineId,
          ];
        }),
      ),
      "sources.csv": file(
        [
          "journal_id",
          "source_kind",
          "source_id",
          "recorded_at",
          "source_url",
          "source_fingerprint",
          "source_schema_version",
          "provenance",
          "original_source_id",
          "snapshot_json",
        ],
        p.sources.map((r) => [
          r.journalId,
          r.sourceKind,
          r.sourceId,
          r.recordedAt,
          r.href,
          r.fingerprint,
          Number(r.snapshot.sourceSchemaVersion || 1),
          String(r.snapshot.provenance || ""),
          String(r.snapshot.reversesId || ""),
          JSON.stringify(r.snapshot),
        ]),
      ),
      "bank-evidence.csv": file(
        [
          "source_bucket",
          "statement_id",
          "statement_reference",
          "statement_account_id",
          "statement_from",
          "statement_through",
          "statement_opening_minor",
          "statement_closing_minor",
          "statement_row_id",
          "transaction_id",
          "posted_on",
          "description",
          "amount_minor",
          "amount_decimal",
          "match_id",
          "match_version",
          "match_active",
          "matched_journal_line_ids",
          "evidence_kind",
        ],
        p.bankRows.map((r) => {
          const statement = p.statements.find((s) => s.id === r.statementId)!,
            m = p.matches.find((m) => m.lineId === r.id);
          return [
            r.postedOn < p.period.from ? "OPENING" : "ACTIVITY",
            statement.id,
            statement.reference,
            statement.accountId,
            statement.from,
            statement.through,
            statement.openingMinor,
            statement.closingMinor,
            r.id,
            r.transactionId,
            r.postedOn,
            r.description,
            r.amountMinor,
            decimal(r.amountMinor),
            m?.id || "",
            m?.version ?? null,
            m?.active ? "YES" : "NO",
            m
              ? p.legs
                  .filter((l) => l.matchId === m.id)
                  .map((l) => l.journalLineId)
                  .join("|")
              : "",
            "MANUAL_IMPORTED_SYNTHETIC",
          ];
        }),
      ),
      "open-items.csv": file(
        [
          "exception_key",
          "code",
          "severity",
          "source_id",
          "source_url",
          "message",
          "evidence_fingerprint",
          "acknowledged_at_capture",
          "follow_up_disposition",
          "follow_up_owner",
          "follow_up_due",
        ],
        exceptions.map((e) => [
          e.key,
          e.code,
          e.severity,
          e.sourceId,
          e.href,
          e.message,
          e.evidenceFingerprint,
          p.acknowledgedExceptionKeys.includes(e.key) ? "YES" : "NO",
          e.review?.disposition || "",
          e.review?.assigneeName || "",
          e.review?.dueOn || "",
        ]),
      ),
    };
    const names: Record<string, string> = {
      summary: "summary.csv",
      trial: "trial-balance.csv",
      journals: "journal-lines.csv",
      sources: "sources.csv",
      bank: "bank-evidence.csv",
      exceptions: "open-items.csv",
    };
    let bytes: Uint8Array, filename: string, type: string;
    if (kind === "bundle") {
      const manifest = {
        schemaVersion: 1,
        mode: p.mode,
        captureId: event.id,
        eventKind: event.kind,
        eventVersion: event.version,
        reviewedPeriodVersion: p.period.reviewedVersion,
        period: p.period,
        closeStatus: p.closeStatus,
        capturedAt: event.createdAt.toISOString(),
        capturedBy: event.actorName,
        practiceId: p.practiceId,
        practiceName: p.practiceName,
        fingerprint: p.fingerprint,
        reason: event.reason,
        currency: "USD",
        basis: "FROZEN_SOURCE_DATE_JOURNALS_CURRENT_COVERAGE_AT_CAPTURE",
        totals: p.totals,
        files: Object.fromEntries(
          Object.entries(files).map(([name, text]) => [
            name,
            {
              sha256: createHash("sha256").update(text).digest("hex"),
              bytes: Buffer.byteLength(text, "utf8"),
            },
          ]),
        ),
      };
      const entries = Object.fromEntries([
        ...Object.entries(files).map(([name, text]) => [name, strToU8(text)]),
        ["manifest.json", strToU8(JSON.stringify(manifest, null, 2) + "\n")],
      ]);
      bytes = zipSync(entries, { level: 6, mtime: new Date("2000-01-01T00:00:00.000Z") });
      filename = `accounting-${event.id}.zip`;
      type = "application/zip";
    } else {
      bytes = strToU8(files[names[kind]]);
      filename = `accounting-${event.id}-${names[kind]}`;
      type = "text/csv; charset=utf-8";
    }
    await audit(tx, ctx, "ACCOUNTING_PERIOD_EXPORTED", "AccountingPeriodEvent", event.id, {
      kind,
      fingerprint: p.fingerprint,
    });
    return { bytes, filename, type };
  });
}

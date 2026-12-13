import { operationsCollector } from "./operations";
import { financialSource, financialResult, type FinancialEvidence } from "./financial";
import { moneyInput } from "../billing/contract";
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { authorize, can, audit, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { assertWorkStaff } from "../work/access";
import { todayKey } from "../format";
import { metricDefinitions, type MetricDefinition } from "./definitions";
import { clinicWindow, reportInput, ReportAccessError, ReportNotFoundError } from "./contract";
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const page = (v?: string) => Math.max(1, Math.min(100000, Number(v) || 1)) | 0;
const maxSources = 5000;
export type ReportSourceRow = {
  id: string;
  href: string;
  label: string;
  basisDate: string;
  status: string;
  locationId: string;
  locationName: string;
  providerId: string;
  providerName: string;
  version: number | null;
  contribution: number;
  provenance?: string;
  amountMinor?: number;
  invoiceId?: string;
  recordType?: string;
  responsibility?: string;
  method?: string;
  originalId?: string;
  sourceEntryId?: string;
  rootKind?: string;
  dueOn?: string;
  taskId?: string;
  installmentMinor?: number | null;
  termsEffectiveAt?: string;
  quantity?: number | null;
  stockUnit?: string;
  openingQuantity?: number | null;
  changeQuantity?: number;
  ageDays?: number;
  intervalEnd?: string;
  numerator?: number;
  denominator?: number;
};
export type ReportResult = {
  definition: MetricDefinition;
  value: number | null;
  unavailableReason?: string;
  ratio?: { numerator: number; denominator: number };
  rows: ReportSourceRow[];
  fingerprint: string;
  breakdown?: { label: string; value: number; unit: string }[];
};
export type ReportSnapshot = {
  schemaVersion: 1 | 2 | 3;
  finance?: FinancialEvidence;
  mode: "SYNTHETIC_LOCAL";
  practiceId: string;
  practiceName: string;
  generatedAt: string;
  generatedBy: string;
  window: ReturnType<typeof clinicWindow>;
  scope: { locationId: string; locationName: string; providerId: string; providerName: string };
  results: ReportResult[];
};
export function visibleDefinitions(ctx: Context) {
  return metricDefinitions.filter((d) => can(ctx, d.permission));
}
export function definitionFingerprint(ctx: Context) {
  return hash(visibleDefinitions(ctx));
}
function checkMetrics(ctx: Context, ids: string[]) {
  return ids.map((id) => {
    const d = metricDefinitions.find((d) => d.id === id);
    if (!d || !can(ctx, d.permission))
      throw new ReportAccessError("A selected metric is unavailable for your current role.");
    if (d.state !== "available")
      throw new Error(`${d.label} is planned for ${d.phase}; it has no report value yet.`);
    return d;
  });
}
function allowedRun(ctx: Context, keys: string[]) {
  return (
    keys.length > 0 &&
    keys.every((k) =>
      metricDefinitions.some(
        (d) => d.id === k && d.state === "available" && can(ctx, d.permission),
      ),
    )
  );
}
async function access(tx: Tx, ctx: Context) {
  await assertWorkStaff(tx, ctx);
  await tx.$executeRaw`SELECT set_config('app.report_user_id',${ctx.userId},true)`;
}
async function options(tx: Tx, ctx: Context) {
  const locations = await tx.location.findMany({
      where: { practiceId: ctx.practiceId },
      select: { id: true, name: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    }),
    providers = (
      await tx.membership.findMany({
        where: { practiceId: ctx.practiceId, roles: { has: "OPTOMETRIST" } },
        select: { active: true, user: { select: { id: true, name: true, active: true } } },
        orderBy: { userId: "asc" },
      })
    ).map((m) => ({ id: m.user.id, name: m.user.name, inactive: !m.active || !m.user.active }));
  return { locations, providers };
}
async function collect(
  tx: Tx,
  ctx: Context,
  d: MetricDefinition,
  window: ReturnType<typeof clinicWindow>,
  scope: ReportSnapshot["scope"],
  opts: Awaited<ReturnType<typeof options>>,
): Promise<ReportResult> {
  const stamp = { gte: new Date(window.start), lt: new Date(window.endExclusive) },
    where = { practiceId: ctx.practiceId },
    loc = scope.locationId ? { locationId: scope.locationId } : {},
    provider = scope.providerId ? { providerId: scope.providerId } : {};
  const common = (locationId: string, providerId: string) => ({
    locationId,
    locationName:
      opts.locations.find((l) => l.id === locationId)?.name || "Not linked to a location",
    providerId,
    providerName: providerId
      ? opts.providers.find((p) => p.id === providerId)?.name || "Historical provider"
      : "Not applicable",
    contribution: 1,
  });
  let rows: ReportSourceRow[];
  if (d.id === "appointments.starts") {
    const records = await tx.appointment.findMany({
      where: { ...where, ...loc, ...provider, startsAt: stamp },
      select: {
        id: true,
        startsAt: true,
        status: true,
        locationId: true,
        providerId: true,
        version: true,
      },
      orderBy: { id: "asc" },
      take: maxSources + 1,
    });
    rows = records.map((a) => ({
      ...common(a.locationId, a.providerId),
      id: a.id,
      href: `/appointments/${a.id}`,
      label: "Appointment",
      basisDate: a.startsAt.toISOString(),
      status: a.status,
      version: a.version,
    }));
  } else if (d.id === "tasks.operations.active_due") {
    const records = await tx.workTask.findMany({
      where: {
        ...where,
        visibility: "OPERATIONS",
        status: { in: ["OPEN", "IN_PROGRESS"] },
        dueOn: { gte: window.from, lte: window.through },
      },
      select: { id: true, patientId: true, dueOn: true, status: true, version: true },
      orderBy: { id: "asc" },
      take: maxSources + 1,
    });
    rows = records.map((t) => ({
      ...common("", ""),
      id: t.id,
      href: `/work/${t.id}`,
      label: "Operational task",
      basisDate: t.dueOn,
      status: t.status,
      version: t.version,
    }));
  } else if (d.id === "encounters.unsigned_created") {
    const records = await tx.encounter.findMany({
      where: {
        ...where,
        ...provider,
        status: "DRAFT",
        signedAt: null,
        createdAt: stamp,
        ...(scope.locationId
          ? { appointment: { is: { practiceId: ctx.practiceId, locationId: scope.locationId } } }
          : {}),
      },
      select: {
        id: true,
        createdAt: true,
        status: true,
        providerId: true,
        version: true,
        appointment: { select: { locationId: true } },
      },
      orderBy: { id: "asc" },
      take: maxSources + 1,
    });
    rows = records.map((e) => ({
      ...common(e.appointment?.locationId || "", e.providerId),
      id: e.id,
      href: `/encounters/${e.id}`,
      label: "Unsigned encounter",
      basisDate: e.createdAt.toISOString(),
      status: e.status,
      version: e.version,
    }));
  } else if (d.id === "inventory.movements_recorded") {
    const records = await tx.inventoryMovement.findMany({
      where: { ...where, ...loc, createdAt: stamp },
      select: {
        id: true,
        itemId: true,
        stockId: true,
        kind: true,
        createdAt: true,
        locationId: true,
      },
      orderBy: { id: "asc" },
      take: maxSources + 1,
    });
    rows = records.map((m) => ({
      ...common(m.locationId, ""),
      id: m.id,
      href: `/inventory/${m.itemId}`,
      label: "Stock movement",
      basisDate: m.createdAt.toISOString(),
      status: m.kind,
      version: null,
    }));
  } else throw new Error("This metric has no source adapter.");
  if (rows.length > maxSources)
    throw new Error(
      `${d.label} exceeds ${maxSources.toLocaleString("en-US")} source records. Narrow the dates or supported filters; no partial report was saved.`,
    );
  return {
    definition: d,
    value: rows.reduce((n, r) => n + r.contribution, 0),
    rows,
    fingerprint: hash(rows),
  };
}
export async function generateReport(ctx: Context, input: unknown) {
  await authorize(ctx, "reports");
  const d = reportInput.parse(input),
    definitions = checkMetrics(ctx, d.metrics),
    fingerprint = hash(d);
  for (const metric of definitions)
    for (const dimension of ["location", "provider"] as const)
      if (d[dimension] && !metric.dimensions.includes(dimension))
        throw new Error(
          `${metric.label} does not support ${dimension} scope. Clear that filter or deselect this metric.`,
        );
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await inPractice(ctx.practiceId, async (tx) => generateReportTx(tx, ctx, input), {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      });
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        ["P2002", "P2034"].includes(e.code) &&
        attempt < 2
      )
        continue;
      throw e;
    }
  }
  throw new Error("Unable to capture a consistent report. Retry with the same settings.");
}
export async function generateReportTx(tx: Tx, ctx: Context, input: unknown) {
  await authorize(ctx, "reports");
  const d = reportInput.parse(input),
    definitions = checkMetrics(ctx, d.metrics),
    fingerprint = hash(d);
  for (const metric of definitions)
    for (const dimension of ["location", "provider"] as const)
      if (d[dimension] && !metric.dimensions.includes(dimension))
        throw new Error(
          `${metric.label} does not support ${dimension} scope. Clear that filter or deselect this metric.`,
        );

  await access(tx, ctx);
  const old = await tx.reportRun.findUnique({
    where: {
      practiceId_actorId_operationKey: {
        practiceId: ctx.practiceId,
        actorId: ctx.userId,
        operationKey: d.operationKey,
      },
    },
  });
  if (old) {
    if (old.fingerprint !== fingerprint)
      throw new Error("This request key was used for different report settings.");
    if (!allowedRun(ctx, old.metricKeys))
      throw new ReportAccessError("Saved report access changed.");
    return { id: old.id };
  }
  if (d.reviewedTimezone !== ctx.timezone || d.registryFingerprint !== definitionFingerprint(ctx))
    throw new Error(
      "Report definitions or practice timezone changed. Reload and review the settings before generating.",
    );
  const opts = await options(tx, ctx),
    location = opts.locations.find((l) => l.id === d.location),
    provider = opts.providers.find((p) => p.id === d.provider);
  if ((d.location && !location) || (d.provider && !provider))
    throw new Error("Choose a location and provider belonging to this practice.");
  const window = clinicWindow(d.from, d.through, ctx.timezone),
    scope = {
      locationId: d.location,
      locationName: location?.name || "All locations",
      providerId: d.provider,
      providerName: provider?.name || "All providers",
    },
    generatedAt = new Date().toISOString(),
    results: ReportResult[] = [];
  const finance = definitions.some((d) => d.domain === "Financial")
    ? await financialSource(tx, ctx, window)
    : null;
  const operations = operationsCollector(tx, ctx, window, scope, opts, generatedAt);
  for (const definition of definitions)
    results.push(
      definition.domain === "Financial"
        ? financialResult(finance!, definition, window)
        : definition.phase === "10C"
          ? await operations(definition)
          : await collect(tx, ctx, definition, window, scope, opts),
    );
  const snapshot: ReportSnapshot = {
    schemaVersion: definitions.some((d) => d.phase === "10C") ? 3 : 2,
    ...(finance ? { finance: finance.info } : {}),
    mode: "SYNTHETIC_LOCAL",
    practiceId: ctx.practiceId,
    practiceName: ctx.practiceName,
    generatedAt,
    generatedBy: ctx.name,
    window,
    scope,
    results,
  };
  const run = await tx.reportRun.create({
    data: {
      practiceId: ctx.practiceId,
      actorId: ctx.userId,
      actorName: ctx.name,
      title: d.title,
      metricKeys: d.metrics,
      filters: json({
        from: d.from,
        through: d.through,
        location: d.location,
        provider: d.provider,
      }),
      snapshot: json(snapshot),
      sourceFingerprint: hash({
        results: results.map((r) => [r.definition.id, r.definition.version, r.fingerprint]),
        financial: finance?.info.fingerprint || null,
      }),
      operationKey: d.operationKey,
      fingerprint,
    },
  });
  await audit(tx, ctx, "REPORT_GENERATED", "ReportRun", run.id, {
    metrics: d.metrics.join(","),
    from: d.from,
    through: d.through,
    mode: snapshot.mode,
  });
  return { id: run.id };
}

async function readRun(tx: Tx, ctx: Context, id: string) {
  const run = await tx.reportRun.findFirst({
    where: { id, practiceId: ctx.practiceId, actorId: ctx.userId },
  });
  if (!run) throw new ReportNotFoundError("Saved report unavailable.");
  if (!allowedRun(ctx, run.metricKeys))
    throw new ReportAccessError(
      "Your current role cannot read every metric in this saved report. Generate a new report with permitted metrics.",
    );
  const snapshot = run.snapshot as unknown as ReportSnapshot;
  if (
    ![1, 2, 3].includes(snapshot.schemaVersion) ||
    snapshot.practiceId !== ctx.practiceId ||
    snapshot.mode !== "SYNTHETIC_LOCAL"
  )
    throw new ReportAccessError("Saved report format unavailable.");
  return { run, snapshot };
}
export async function reportingWorkspace(ctx: Context, q: Record<string, string> = {}) {
  await authorize(ctx, "reports");
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await access(tx, ctx);
      const opts = await options(tx, ctx),
        definitions = visibleDefinitions(ctx),
        today = todayKey(ctx.timezone),
        historyPage = page(q.historyPage),
        sourcePage = page(q.sourcePage);
      const all = (
        await tx.reportRun.findMany({
          where: { practiceId: ctx.practiceId, actorId: ctx.userId },
          select: { id: true, title: true, metricKeys: true, createdAt: true, actorName: true },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        })
      ).filter((r) => allowedRun(ctx, r.metricKeys));
      let selected = null;
      if (q.run) {
        const { run, snapshot } = await readRun(tx, ctx, q.run),
          metric =
            snapshot.results.find((r) => r.definition.id === q.metric) || snapshot.results[0];
        selected = {
          id: run.id,
          title: run.title,
          actorName: run.actorName,
          createdAt: run.createdAt.toISOString(),
          sourceFingerprint: run.sourceFingerprint,
          mode: snapshot.mode,
          practiceName: snapshot.practiceName,
          window: snapshot.window,
          scope: snapshot.scope,
          generatedAt: snapshot.generatedAt,
          results: snapshot.results.map(
            ({ definition, value, fingerprint, breakdown, unavailableReason, ratio }) => ({
              definition,
              value,
              fingerprint,
              breakdown,
              unavailableReason,
              ratio,
            }),
          ),
          finance: snapshot.finance
            ? {
                ...snapshot.finance,
                evidence: undefined,
                evidenceTotal: snapshot.finance.evidence.length,
                dailyTotal: snapshot.finance.daily.length,
                dailyPage: page(q.dayPage),
                daily: snapshot.finance.daily.slice(
                  (page(q.dayPage) - 1) * 20,
                  page(q.dayPage) * 20,
                ),
              }
            : null,
          metricId: metric.definition.id,
          sourceTotal: metric.rows.length,
          sourceRows: metric.rows.slice((sourcePage - 1) * 20, sourcePage * 20),
        };
        await audit(tx, ctx, "REPORT_VIEWED", "ReportRun", run.id, {
          metric: metric.definition.id,
        });
      }
      return {
        ...opts,
        today,
        timezone: ctx.timezone,
        definitions,
        registryFingerprint: definitionFingerprint(ctx),
        historyPage,
        historyTotal: all.length,
        history: all
          .slice((historyPage - 1) * 20, historyPage * 20)
          .map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
        sourcePage,
        selected,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export type ReportingWorkspace = Awaited<ReturnType<typeof reportingWorkspace>>;
type CsvValue = string | number | null | { decimal: string };
const decimal = (minor: number) => ({ decimal: moneyInput(minor) });
function csvCell(v: CsvValue) {
  if (v !== null && typeof v === "object") {
    if (!/^-?\d+\.\d{2}$/.test(v.decimal)) throw new Error("Invalid currency export value.");
    return '"' + v.decimal + '"';
  }
  const s = v === null ? "" : String(v),
    safe = typeof v === "string" && /^[\s]*[=+\-@\t\r]/.test(s) ? "'" + s : s;
  return '"' + safe.replaceAll('"', '""') + '"';
}
export async function reportCsv(ctx: Context, id: string, kind: string) {
  await authorize(ctx, "reports");
  if (!["summary", "sources", "financial", "daily"].includes(kind))
    throw new Error("Choose summary or source CSV, financial evidence or daily reconciliation.");
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await access(tx, ctx);
      const { run, snapshot: s } = await readRun(tx, ctx, id);
      let rows: CsvValue[][];
      const meta = [
        run.id,
        run.title,
        s.mode,
        s.practiceId,
        s.practiceName,
        s.generatedAt,
        s.generatedBy,
        s.window.timezone,
        s.window.from,
        s.window.through,
        s.window.start,
        s.window.endExclusive,
        s.scope.locationId,
        s.scope.locationName,
        s.scope.providerId,
        s.scope.providerName,
      ];
      const headings = [
        "report_id",
        "report_title",
        "data_mode",
        "practice_id",
        "practice_name",
        "generated_at",
        "generated_by",
        "clinic_timezone",
        "from_inclusive",
        "through_inclusive",
        "start_utc_inclusive",
        "end_utc_exclusive",
        "location_filter_id",
        "location_filter",
        "provider_filter_id",
        "provider_filter",
      ];
      if ((kind === "financial" || kind === "daily") && !s.finance)
        throw new Error("Financial evidence is unavailable in this snapshot.");
      if (kind === "daily") {
        const fields = [
          "day",
          "openingMinor",
          "chargesMinor",
          "adjustmentsMinor",
          "manualReceiptsMinor",
          "portalReceiptsMinor",
          "payerReceiptsMinor",
          "transfersMinor",
          "allocationMinor",
          "changeMinor",
          "closingMinor",
          "differenceMinor",
        ] as const;
        rows = [
          [...headings, "amount_unit", "bank_settlement", ...fields],
          ...s.finance!.daily.map((d) => [
            ...meta,
            "USD_MINOR",
            s.finance!.bankSettlement,
            ...fields.map((k) => d[k]),
          ]),
        ];
      } else if (kind === "financial") {
        rows = [
          [
            ...headings,
            "amount_unit",
            "record_type",
            "source_id",
            "source_url",
            "recorded_at",
            "kind",
            "amount_minor",
            "amount_decimal",
            "responsibility",
            "invoice_id",
            "original_id",
            "payment_source_id",
            "method",
            "provenance",
            "due_on",
            "task_id",
            "installment_minor",
            "terms_effective_at",
            "source_version",
          ],
          ...s.finance!.evidence.map((r) => [
            ...meta,
            "USD_MINOR",
            r.recordType || "",
            r.id,
            r.href,
            r.basisDate,
            r.status,
            r.amountMinor ?? null,
            r.amountMinor === undefined ? "" : decimal(r.amountMinor),
            r.responsibility || "",
            r.invoiceId || "",
            r.originalId || "",
            r.sourceEntryId || "",
            r.method || "",
            r.provenance || "",
            r.dueOn || "",
            r.taskId || "",
            r.installmentMinor ?? null,
            r.termsEffectiveAt || "",
            r.version,
          ]),
        ];
      } else if (kind === "summary")
        rows = [
          [
            ...headings,
            "metric_id",
            "definition_version",
            "metric_label",
            "value",
            "unit",
            "date_basis",
            "date_field",
            "meaning",
            "includes",
            "excludes",
            "interpretation",
            "source_fingerprint",
            ...(s.schemaVersion >= 2 ? ["value_decimal", "currency"] : []),
            ...(s.schemaVersion >= 3
              ? ["unavailable_reason", "ratio_numerator_minutes", "ratio_denominator_minutes"]
              : []),
          ],
          ...s.results.map((r) => [
            ...meta,
            r.definition.id,
            r.definition.version,
            r.definition.label,
            r.value,
            r.definition.unit,
            r.definition.basis,
            r.definition.dateField,
            r.definition.meaning,
            r.definition.includes,
            r.definition.excludes,
            r.definition.interpretation,
            r.fingerprint,
            ...(s.schemaVersion >= 2
              ? [
                  r.definition.unit === "USD_MINOR" && r.value !== null ? decimal(r.value) : "",
                  r.definition.unit === "USD_MINOR" ? "USD" : "",
                ]
              : []),
            ...(s.schemaVersion >= 3
              ? [
                  r.unavailableReason || "",
                  r.ratio?.numerator ?? null,
                  r.ratio?.denominator ?? null,
                ]
              : []),
          ]),
        ];
      else
        rows = [
          [
            ...headings,
            "metric_id",
            "definition_version",
            "unit",
            "source_id",
            "source_url",
            "source_label",
            "basis_date",
            "source_status",
            "source_version",
            "source_location_id",
            "source_location",
            "source_provider_id",
            "source_provider",
            "contribution",
            ...(s.schemaVersion >= 2
              ? [
                  "contribution_decimal",
                  "currency",
                  "record_type",
                  "provenance",
                  "original_id",
                  "payment_source_id",
                  "responsibility",
                  "method",
                ]
              : []),
            ...(s.schemaVersion >= 3
              ? [
                  "contribution_unit",
                  "quantity",
                  "stock_unit",
                  "opening_quantity",
                  "period_change_quantity",
                  "age_days",
                  "interval_end",
                  "reserved_minutes",
                  "bookable_minutes",
                ]
              : []),
          ],
          ...s.results.flatMap((r) =>
            r.rows.map((x) => [
              ...meta,
              r.definition.id,
              r.definition.version,
              r.definition.unit,
              x.id,
              x.href,
              x.label,
              x.basisDate,
              x.status,
              x.version,
              x.locationId,
              x.locationName,
              x.providerId,
              x.providerName,
              x.contribution,
              ...(s.schemaVersion >= 2
                ? [
                    r.definition.unit === "USD_MINOR" ? decimal(x.contribution) : "",
                    r.definition.unit === "USD_MINOR" ? "USD" : "",
                    x.recordType || "",
                    x.provenance || "",
                    x.originalId || "",
                    x.sourceEntryId || "",
                    x.responsibility || "",
                    x.method || "",
                  ]
                : []),
              ...(s.schemaVersion >= 3
                ? [
                    r.definition.unit === "BASIS_POINTS" ? "minutes" : r.definition.unit,
                    x.quantity ?? null,
                    x.stockUnit || "",
                    x.openingQuantity ?? null,
                    x.changeQuantity ?? null,
                    x.ageDays ?? null,
                    x.intervalEnd || "",
                    x.numerator ?? null,
                    x.denominator ?? null,
                  ]
                : []),
            ]),
          ),
        ];
      await audit(tx, ctx, "REPORT_EXPORTED", "ReportRun", run.id, {
        kind,
        rows: rows.length - 1,
        mode: s.mode,
      });
      return rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}

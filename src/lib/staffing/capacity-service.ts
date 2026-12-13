import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { authorize, audit, can, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { assertWorkStaff } from "../work/access";
import { patientLock } from "../billing/service";
import { staffingAbsences, absenceFlags } from "./planning-service";
import { daySchema, localInstant, shiftDay } from "../scheduling/calendar";
import { todayKey } from "../format";
import { capacityInput } from "./capacity-contract";
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const overlap = (a: { startsAt: Date; endsAt: Date }, b: { startsAt: Date; endsAt: Date }) =>
  +a.startsAt < +b.endsAt && +a.endsAt > +b.startsAt;
const covers = (a: { startsAt: Date; endsAt: Date }, b: { startsAt: Date; endsAt: Date }) =>
  +a.startsAt <= +b.startsAt && +a.endsAt >= +b.endsAt;
const page = (s?: string) => Math.min(100000, Math.max(1, Number(s) || 1)) | 0;
async function source(tx: Tx, ctx: Context, date: string) {
  const start = localInstant(date + "T00:00", ctx.timezone),
    end = localInstant(shiftDay(date, 2) + "T00:00", ctx.timezone);
  const breaks = await tx.coverageBreak.findMany({
      where: { practiceId: ctx.practiceId, startsAt: { lt: end }, endsAt: { gt: start } },
      orderBy: { id: "asc" },
    }),
    references = breaks.flatMap((b) => [b.coverageId, ...(b.reliefId ? [b.reliefId] : [])]);
  const [coverage, teams, targets, profiles, functions, locations, memberships, absences] =
    await Promise.all([
      tx.coverageAssignment.findMany({
        where: {
          practiceId: ctx.practiceId,
          OR: [{ startsAt: { lt: end }, endsAt: { gt: start } }, { id: { in: references } }],
        },
        orderBy: { id: "asc" },
      }),
      tx.coverageTeam.findMany({ where: { practiceId: ctx.practiceId }, orderBy: { id: "asc" } }),
      tx.coverageTarget.findMany({ where: { practiceId: ctx.practiceId }, orderBy: { id: "asc" } }),
      tx.staffProfile.findMany({ where: { practiceId: ctx.practiceId }, orderBy: { id: "asc" } }),
      tx.staffFunction.findMany({ where: { practiceId: ctx.practiceId }, orderBy: { id: "asc" } }),
      tx.location.findMany({
        where: { practiceId: ctx.practiceId },
        select: { id: true, name: true },
        orderBy: { id: "asc" },
      }),
      tx.membership.findMany({
        where: { practiceId: ctx.practiceId },
        select: {
          userId: true,
          active: true,
          roles: true,
          user: { select: { active: true, name: true } },
        },
        orderBy: { id: "asc" },
      }),
      staffingAbsences(tx, ctx.practiceId, start, end),
    ]);
  const s = {
    date,
    timezone: ctx.timezone,
    coverage,
    teams,
    targets,
    profiles,
    functions,
    locations,
    memberships,
    breaks,
    ...absences,
  };
  return { ...s, fingerprint: hash(s) };
}
type Source = Awaited<ReturnType<typeof source>>;
type Coverage = Source["coverage"][number];
function eligible(s: Source, c: Coverage) {
  const p = s.profiles.find((p) => p.id === c.staffId);
  return (
    !c.cancelled &&
    !!p?.active &&
    p.functionIds.includes(c.functionId) &&
    p.locationIds.includes(c.locationId) &&
    s.functions.some((f) => f.id === c.functionId && f.active) &&
    (!p.userId ||
      s.memberships.some(
        (m) => m.userId === p.userId && m.active && m.user.active && m.roles.length,
      ))
  );
}
function present(s: Source, c: Coverage, span: { startsAt: Date; endsAt: Date }) {
  const f = absenceFlags(s, c.staffId, span);
  return eligible(s, c) && covers(c, span) && !f.approved && !f.unavailable;
}
function breakPerson(s: Source, b: Source["breaks"][number], relief = false) {
  return relief
    ? b.reliefStaffId || s.coverage.find((c) => c.id === b.reliefId)?.staffId
    : b.sourceStaffId || s.coverage.find((c) => c.id === b.coverageId)?.staffId;
}
function breakProblems(s: Source, b: Source["breaks"][number]) {
  const outgoing = s.coverage.find((c) => c.id === b.coverageId),
    relief = b.reliefId ? s.coverage.find((c) => c.id === b.reliefId) : null;
  const issues: string[] = [];
  if (!b.sourceStaffId) issues.push("Original break person not recorded; review legacy record");
  else if (outgoing?.staffId !== b.sourceStaffId)
    issues.push("Source shift changed person; cancel and replace this break");
  if (!outgoing || !present(s, outgoing, b))
    issues.push("Source shift eligibility or availability changed");
  if (
    b.reliefId &&
    (!relief ||
      !b.reliefStaffId ||
      relief.staffId !== b.reliefStaffId ||
      !present(s, relief, b) ||
      relief.staffId === outgoing?.staffId ||
      relief.functionId !== outgoing?.functionId ||
      relief.locationId !== outgoing?.locationId ||
      s.breaks.some(
        (x) =>
          !x.cancelled &&
          x.id !== b.id &&
          overlap(x, b) &&
          (breakPerson(s, x) === relief.staffId || breakPerson(s, x, true) === relief.staffId),
      ))
  )
    issues.push("Relief needs review");
  if (!b.reliefId) issues.push("No relief assigned");
  return issues;
}
export function analyzeCapacity(s: Source) {
  const warnings: {
    targetId: string;
    locationId: string;
    functionId: string;
    start: string;
    end: string;
    minimum: number;
    actual: number | null;
    message: string;
  }[] = [];
  const weekday = (new Date(s.date + "T12:00Z").getUTCDay() + 6) % 7;
  for (const t of s.targets.filter((t) => t.active && t.weekday === weekday)) {
    let start: Date, end: Date;
    try {
      start = localInstant(s.date + "T" + t.startTime, s.timezone);
      end = localInstant(s.date + "T" + t.endTime, s.timezone);
    } catch {
      warnings.push({
        targetId: t.id,
        locationId: t.locationId,
        functionId: t.functionId,
        start: localInstant(s.date + "T00:00", s.timezone).toISOString(),
        end: localInstant(shiftDay(s.date, 1) + "T00:00", s.timezone).toISOString(),
        minimum: t.minimum,
        actual: null,
        message: "Target time is ambiguous or nonexistent. Review configuration.",
      });
      continue;
    }
    if (!s.functions.some((f) => f.id === t.functionId && f.active)) {
      warnings.push({
        targetId: t.id,
        locationId: t.locationId,
        functionId: t.functionId,
        start: start.toISOString(),
        end: end.toISOString(),
        minimum: t.minimum,
        actual: null,
        message: "Target duty is inactive. Review configuration.",
      });
      continue;
    }
    const points = [
      +start,
      +end,
      ...s.coverage.flatMap((c) => [+c.startsAt, +c.endsAt]),
      ...s.breaks.filter((b) => !b.cancelled).flatMap((b) => [+b.startsAt, +b.endsAt]),
      ...s.leave.filter((l) => l.status === "APPROVED").flatMap((l) => [+l.startsAt, +l.endsAt]),
      ...s.availability
        .filter((a) => a.kind === "UNAVAILABLE")
        .flatMap((a) => [+a.startsAt, +a.endsAt]),
    ];
    const boundaries = [...new Set(points.filter((p) => p >= +start && p <= +end))].sort(
      (a, b) => a - b,
    );
    for (let i = 0; i < boundaries.length - 1; i++) {
      const a = boundaries[i],
        b = boundaries[i + 1],
        span = { startsAt: new Date(a), endsAt: new Date(b) },
        staff = new Set(
          s.coverage
            .filter(
              (c) =>
                c.functionId === t.functionId &&
                c.locationId === t.locationId &&
                present(s, c, span) &&
                !s.breaks.some(
                  (x) => !x.cancelled && overlap(x, span) && breakPerson(s, x) === c.staffId,
                ),
            )
            .map((c) => c.staffId),
        );
      if (staff.size < t.minimum) {
        const prior = warnings.at(-1);
        if (
          prior?.targetId === t.id &&
          prior.end === span.startsAt.toISOString() &&
          prior.actual === staff.size
        )
          prior.end = span.endsAt.toISOString();
        else
          warnings.push({
            targetId: t.id,
            locationId: t.locationId,
            functionId: t.functionId,
            start: span.startsAt.toISOString(),
            end: span.endsAt.toISOString(),
            minimum: t.minimum,
            actual: staff.size,
            message: "Below configured coverage target",
          });
      }
    }
  }
  return warnings;
}
export async function capacityDay(
  tx: Tx,
  ctx: Context,
  date: string,
  location = "",
  sourceLimit?: number,
) {
  const s = await source(tx, ctx, date);
  const sourceCount =
    s.coverage.length +
    s.breaks.length +
    s.targets.length +
    s.profiles.length +
    s.functions.length +
    s.memberships.length +
    s.teams.length +
    s.leave.length +
    s.availability.length;
  if (sourceLimit && sourceCount > sourceLimit)
    throw new Error("Coverage report exceeds 5,000 source records; no partial snapshot was saved.");
  const warnings = analyzeCapacity(s).filter((w) => !location || w.locationId === location);
  return {
    warnings,
    sourceFingerprint: s.fingerprint,
    sourceCount,
    targetCount: s.targets.filter(
      (t) =>
        t.active &&
        (!location || t.locationId === location) &&
        t.weekday === (new Date(date + "T12:00Z").getUTCDay() + 6) % 7,
    ).length,
    breakIssueCount: s.breaks.filter(
      (b) =>
        !b.cancelled &&
        (!location || s.coverage.find((c) => c.id === b.coverageId)?.locationId === location) &&
        overlap(b, {
          startsAt: localInstant(date + "T00:00", ctx.timezone),
          endsAt: localInstant(shiftDay(date, 1) + "T00:00", ctx.timezone),
        }) &&
        breakProblems(s, b).length,
    ).length,
  };
}
export async function saveCapacity(ctx: Context, input: unknown) {
  await authorize(ctx, "patients");
  const d = capacityInput.parse(input);
  if (d.kind !== "HANDOFF") await authorize(ctx, "settings");
  else if (d.visibility === "CLINICAL") await authorize(ctx, "chart");
  return inPractice(ctx.practiceId, async (tx) => {
    await assertWorkStaff(tx, ctx);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":staffing"}))`;
    const fingerprint = hash(d),
      retry = await tx.staffingEvent.findUnique({
        where: {
          practiceId_operationKey: { practiceId: ctx.practiceId, operationKey: d.operationKey },
        },
      });
    if (retry) {
      if (retry.fingerprint !== fingerprint)
        throw new Error("This request key was used for different details.");
      return {
        id: retry.entityId,
        version: (retry.snapshot as { after?: { version?: number } }).after?.version || 1,
      };
    }
    if (d.kind === "HANDOFF") {
      if (d.from === d.to) throw new Error("Choose a different recipient or Unassigned.");
      const from = d.from
          ? await tx.staffProfile.findFirst({ where: { practiceId: ctx.practiceId, id: d.from } })
          : null,
        to = d.to
          ? await tx.staffProfile.findFirst({
              where: { practiceId: ctx.practiceId, id: d.to, active: true },
            })
          : null;
      if ((d.from && !from?.userId) || (d.to && !to?.userId))
        throw new Error("Choose staff profiles linked to accounts, or Unassigned.");
      const assignee = to
        ? await tx.membership.findFirst({
            where: {
              practiceId: ctx.practiceId,
              userId: to.userId!,
              active: true,
              user: { active: true },
            },
            include: { user: { select: { name: true } } },
          })
        : null;
      if (
        to &&
        (!assignee ||
          !assignee.roles.length ||
          (d.visibility === "CLINICAL" && !can(assignee, "chart")))
      )
        throw new Error("Choose an active recipient permitted to access this work.");
      if (new Set(d.tasks.map((t) => t.id)).size !== d.tasks.length)
        throw new Error("Select each task once.");
      const rows = await tx.workTask.findMany({
        where: {
          practiceId: ctx.practiceId,
          id: { in: d.tasks.map((t) => t.id) },
          visibility: d.visibility,
        },
      });
      if (rows.length !== d.tasks.length) throw new Error("Selected work is unavailable.");
      for (const id of [...new Set(rows.map((t) => t.patientId))].sort())
        await patientLock(tx, ctx, id);
      await assertWorkStaff(tx, ctx);
      if (assignee) {
        const latest = await tx.membership.findFirst({
          where: {
            practiceId: ctx.practiceId,
            userId: assignee.userId,
            active: true,
            user: { active: true },
          },
        });
        if (
          !latest ||
          !latest.roles.length ||
          (d.visibility === "CLINICAL" && !can(latest, "chart"))
        )
          throw new Error("Recipient access changed. Review the handoff again.");
      }
      const current = await tx.workTask.findMany({
        where: {
          practiceId: ctx.practiceId,
          id: { in: d.tasks.map((t) => t.id) },
          visibility: d.visibility,
        },
      });
      for (const t of current) {
        if (
          t.version !== d.tasks.find((x) => x.id === t.id)?.version ||
          !["OPEN", "IN_PROGRESS"].includes(t.status) ||
          t.assigneeId !== (from?.userId || null)
        )
          throw new Error(
            "Selected work changed. Refresh and review again; your selection is kept.",
          );
      }
      if (current.length !== d.tasks.length) throw new Error("Selected work changed.");
      for (const before of current) {
        const after = await tx.workTask.update({
          where: { id: before.id },
          data: {
            assigneeId: assignee?.userId || null,
            assigneeName: assignee?.user.name || null,
            version: before.version + 1,
            actorId: ctx.userId,
            actorName: ctx.name,
          },
        });
        await tx.workTaskEvent.create({
          data: {
            practiceId: ctx.practiceId,
            patientId: before.patientId,
            taskId: before.id,
            operationKey: d.operationKey + ":" + before.id,
            fingerprint,
            kind: "REASSIGNED",
            snapshot: json({ before, after }),
            reason: d.reason,
            actorId: ctx.userId,
            actorName: ctx.name,
          },
        });
        await audit(tx, ctx, "WORK_TASK_REASSIGNED", "Patient", before.patientId, {
          taskId: before.id,
          visibility: before.visibility,
          version: after.version,
        });
      }
      const id = randomUUID();
      await tx.staffingEvent.create({
        data: {
          practiceId: ctx.practiceId,
          entityId: id,
          kind: "WORK_HANDOFF",
          operationKey: d.operationKey,
          fingerprint,
          snapshot: json({ count: current.length, visibility: d.visibility }),
          reason: "Reviewed work reassignment",
          actorId: ctx.userId,
          actorName: ctx.name,
        },
      });
      return { id, version: 1 };
    }
    const old = d.id
      ? d.kind === "TEAM"
        ? await tx.coverageTeam.findFirst({ where: { practiceId: ctx.practiceId, id: d.id } })
        : d.kind === "BREAK"
          ? await tx.coverageBreak.findFirst({ where: { practiceId: ctx.practiceId, id: d.id } })
          : await tx.coverageTarget.findFirst({ where: { practiceId: ctx.practiceId, id: d.id } })
      : null;
    if (d.id ? !old || old.version !== d.version : d.version !== 0)
      throw new Error("Coverage configuration changed. Reload before saving; your draft is kept.");
    const stamp = { version: d.version + 1, actorName: ctx.name };
    let saved;
    if (d.kind === "TARGET") {
      if (d.endTime <= d.startTime)
        throw new Error(
          "Target closing time must follow opening time. Split overnight targets into two days.",
        );
      if (
        !(await tx.location.findFirst({
          where: { practiceId: ctx.practiceId, id: d.locationId },
        })) ||
        !(await tx.staffFunction.findFirst({
          where: { practiceId: ctx.practiceId, id: d.functionId },
        }))
      )
        throw new Error("Choose a location and duty in this practice.");
      if (
        d.active &&
        (await tx.coverageTarget.findFirst({
          where: {
            practiceId: ctx.practiceId,
            id: { not: d.id || "" },
            locationId: d.locationId,
            functionId: d.functionId,
            weekday: d.weekday,
            active: true,
            startTime: { lt: d.endTime },
            endTime: { gt: d.startTime },
          },
        }))
      )
        throw new Error("Active target windows for the same duty and location cannot overlap.");
      const data = {
        locationId: d.locationId,
        functionId: d.functionId,
        weekday: d.weekday,
        startTime: d.startTime,
        endTime: d.endTime,
        minimum: d.minimum,
        active: d.active,
        ...stamp,
      };
      saved = old
        ? await tx.coverageTarget.update({ where: { id: old.id }, data })
        : await tx.coverageTarget.create({ data: { practiceId: ctx.practiceId, ...data } });
    } else {
      const s = await source(tx, ctx, d.date);
      if (s.fingerprint !== d.sourceFingerprint)
        throw new Error(
          "Coverage, breaks or availability changed. Reload and review before saving.",
        );
      const c = s.coverage.find((c) => c.id === d.coverageId);
      if (!c) throw new Error("Source coverage unavailable for this day.");
      if (old && "coverageId" in old && old.coverageId !== c.id)
        throw new Error("Source coverage cannot be changed.");
      const day = {
        startsAt: localInstant(d.date + "T00:00", ctx.timezone),
        endsAt: localInstant(shiftDay(d.date, 1) + "T00:00", ctx.timezone),
      };
      if (!(d.kind === "BREAK" && d.cancelled) && !overlap(c, day))
        throw new Error("Choose source coverage on the selected day.");
      if (d.kind === "TEAM") {
        if (!old && s.teams.some((t) => t.coverageId === c.id))
          throw new Error("This coverage team changed. Reload before editing.");
        if (
          d.providerId &&
          (!eligible(s, c) ||
            !s.memberships.some(
              (m) =>
                m.userId === d.providerId &&
                m.active &&
                m.user.active &&
                m.roles.includes("OPTOMETRIST"),
            ))
        )
          throw new Error("Choose an active optometrist and eligible source shift.");
        const data = { coverageId: c.id, providerId: d.providerId, ...stamp };
        saved = old
          ? await tx.coverageTeam.update({ where: { id: old.id }, data })
          : await tx.coverageTeam.create({ data: { practiceId: ctx.practiceId, ...data } });
      } else {
        const original = d.cancelled && old && "startsAt" in old ? old : null;
        const span = original
          ? { startsAt: original.startsAt, endsAt: original.endsAt }
          : {
              startsAt: localInstant(d.start, ctx.timezone),
              endsAt: localInstant(d.end, ctx.timezone),
            };
        if (+span.endsAt <= +span.startsAt || +span.endsAt - +span.startsAt > 4 * 3600000)
          throw new Error("Breaks must last between one minute and four hours.");
        if (!d.cancelled && d.start.slice(0, 10) !== d.date)
          throw new Error("Breaks must start on the selected day.");
        if (d.cancelled && !old) throw new Error("Only an existing break may be cancelled.");
        if (!d.cancelled) {
          if (old && "sourceStaffId" in old && old.sourceStaffId && old.sourceStaffId !== c.staffId)
            throw new Error(
              "Source shift changed person. Cancel this break and create a replacement.",
            );
          if (!present(s, c, span))
            throw new Error(
              "Break must fit eligible source coverage without approved leave or unavailability.",
            );
          if (
            s.breaks.some(
              (b) =>
                !b.cancelled &&
                b.id !== d.id &&
                overlap(b, span) &&
                breakPerson(s, b) === c.staffId,
            )
          )
            throw new Error("This staff member already has an overlapping break.");
          if (
            s.breaks.some(
              (b) =>
                !b.cancelled &&
                b.id !== d.id &&
                overlap(b, span) &&
                breakPerson(s, b, true) === c.staffId,
            )
          )
            throw new Error("This person is providing relief for another break at that time.");
          if (d.reliefId) {
            const r = s.coverage.find((r) => r.id === d.reliefId);
            if (
              !r ||
              r.staffId === c.staffId ||
              r.functionId !== c.functionId ||
              r.locationId !== c.locationId ||
              !present(s, r, span)
            )
              throw new Error(
                "Relief must be another eligible shift covering the same duty, location and full break.",
              );
            if (
              s.breaks.some(
                (b) =>
                  !b.cancelled &&
                  b.id !== d.id &&
                  overlap(b, span) &&
                  (breakPerson(s, b) === r.staffId || breakPerson(s, b, true) === r.staffId),
              )
            )
              throw new Error("Relief is already on a break or covering another break.");
          } else if (!d.uncoveredAcknowledged)
            throw new Error("Acknowledge the uncovered break or choose relief.");
        }
        const data = {
          coverageId: c.id,
          sourceStaffId: original ? original.sourceStaffId : c.staffId,
          reliefStaffId: original
            ? original.reliefStaffId
            : d.reliefId
              ? s.coverage.find((r) => r.id === d.reliefId)!.staffId
              : null,
          reliefId: original ? original.reliefId : d.reliefId,
          ...span,
          cancelled: d.cancelled,
          ...stamp,
        };
        saved = old
          ? await tx.coverageBreak.update({ where: { id: old.id }, data })
          : await tx.coverageBreak.create({ data: { practiceId: ctx.practiceId, ...data } });
      }
    }
    await tx.staffingEvent.create({
      data: {
        practiceId: ctx.practiceId,
        entityId: saved.id,
        kind: d.kind,
        operationKey: d.operationKey,
        fingerprint,
        snapshot: json({ before: old, after: saved }),
        reason: d.reason,
        actorId: ctx.userId,
        actorName: ctx.name,
      },
    });
    await audit(tx, ctx, "STAFFING_" + d.kind, "Staffing", saved.id, { version: saved.version });
    return { id: saved.id, version: saved.version };
  });
}
export async function capacityWorkspace(ctx: Context, q: Record<string, string> = {}) {
  await authorize(ctx, "patients");
  const date = daySchema.parse(q.date || todayKey(ctx.timezone)),
    manager = can(ctx, "settings"),
    clinical = can(ctx, "chart"),
    visibility = q.visibility === "CLINICAL" && clinical ? "CLINICAL" : "OPERATIONS";
  const taskPage = page(q.taskPage),
    coveragePage = page(q.coveragePage),
    breakPage = page(q.breakPage),
    targetPage = page(q.targetPage),
    warningPage = page(q.warningPage),
    historyPage = page(q.historyPage);
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await assertWorkStaff(tx, ctx);
      const s = await source(tx, ctx, date);
      if (q.location && !s.locations.some((l) => l.id === q.location))
        throw new Error("Location unavailable.");
      const from = q.from || "",
        fromProfile = from ? s.profiles.find((p) => p.id === from) : null;
      if (from && !fromProfile?.userId)
        throw new Error("Choose a linked source staff profile, or Unassigned.");
      const day = {
          startsAt: localInstant(date + "T00:00", ctx.timezone),
          endsAt: localInstant(shiftDay(date, 1) + "T00:00", ctx.timezone),
        },
        location = q.location || "";
      const coverage = s.coverage.filter(
        (c) => overlap(c, day) && (!location || c.locationId === location),
      );
      const breaks = s.breaks.filter(
        (b) =>
          overlap(b, day) &&
          (!location || s.coverage.find((c) => c.id === b.coverageId)?.locationId === location),
      );
      const targets = s.targets.filter((t) => !location || t.locationId === location),
        warnings = analyzeCapacity(s).filter((w) => !location || w.locationId === location);
      const taskWhere = {
        practiceId: ctx.practiceId,
        visibility,
        status: { in: ["OPEN", "IN_PROGRESS"] },
        assigneeId: fromProfile?.userId || null,
      };
      const tasks = await tx.workTask.findMany({
          where: taskWhere,
          select: {
            id: true,
            version: true,
            title: true,
            status: true,
            assigneeName: true,
            dueOn: true,
            patient: { select: { firstName: true, lastName: true, mrn: true } },
          },
          orderBy: [{ dueOn: "asc" }, { id: "asc" }],
          skip: (taskPage - 1) * 20,
          take: 20,
        }),
        taskCount = await tx.workTask.count({ where: taskWhere });
      let history: {
          id: string;
          actorName: string;
          reason: string;
          kind: string;
          createdAt: string;
          changes: { label: string; before: string; after: string }[];
        }[] = [],
        historyCount = 0;
      if (q.history) {
        if (
          !manager ||
          (!(await tx.coverageTeam.findFirst({
            where: { practiceId: ctx.practiceId, id: q.history },
          })) &&
            !(await tx.coverageBreak.findFirst({
              where: { practiceId: ctx.practiceId, id: q.history },
            })) &&
            !(await tx.coverageTarget.findFirst({
              where: { practiceId: ctx.practiceId, id: q.history },
            })))
        )
          throw new Error("Coverage history unavailable.");
        const where = { practiceId: ctx.practiceId, entityId: q.history };
        historyCount = await tx.staffingEvent.count({ where });
        const label = (key: string, value: unknown): string => {
          if (value === null || value === undefined) return "—";
          if (key === "coverageId" || key === "reliefId") {
            const c = s.coverage.find((c) => c.id === value);
            return c
              ? (s.profiles.find((p) => p.id === c.staffId)?.displayName || "Staff") +
                  " · " +
                  c.startsAt.toISOString()
              : "Historical shift";
          }
          if (key === "sourceStaffId" || key === "reliefStaffId")
            return s.profiles.find((p) => p.id === value)?.displayName || "Historical staff";
          if (key === "providerId")
            return (
              s.memberships.find((m) => m.userId === value)?.user.name || "Historical provider"
            );
          if (key === "functionId")
            return s.functions.find((f) => f.id === value)?.name || "Historical duty";
          if (key === "locationId")
            return s.locations.find((l) => l.id === value)?.name || "Historical location";
          return typeof value === "boolean" ? (value ? "Yes" : "No") : String(value);
        };
        const labels: Record<string, string> = {
          sourceStaffId: "Person taking break",
          reliefStaffId: "Relief person",
          coverageId: "Source shift",
          reliefId: "Relief shift",
          providerId: "Provider",
          functionId: "Duty",
          locationId: "Location",
          weekday: "Weekday (Monday = 0)",
          startTime: "Opens",
          endTime: "Closes",
          minimum: "Minimum staff",
          active: "Active",
          startsAt: "Starts (UTC)",
          endsAt: "Ends (UTC)",
          cancelled: "Cancelled",
          version: "Revision",
        };
        history = (
          await tx.staffingEvent.findMany({
            where,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            skip: (historyPage - 1) * 20,
            take: 20,
          })
        ).map((e) => {
          const snap = e.snapshot as {
            before: Record<string, unknown> | null;
            after: Record<string, unknown>;
          };
          return {
            id: e.id,
            actorName: e.actorName,
            reason: e.reason,
            kind: e.kind,
            createdAt: e.createdAt.toISOString(),
            changes: Object.entries(labels)
              .filter(
                ([k]) =>
                  k in snap.after &&
                  JSON.stringify(snap.before?.[k]) !== JSON.stringify(snap.after[k]),
              )
              .map(([k, labelName]) => ({
                label: labelName,
                before: label(k, snap.before?.[k]),
                after: label(k, snap.after[k]),
              })),
          };
        });
      }
      return {
        date,
        timezone: ctx.timezone,
        manager,
        clinical,
        location,
        from,
        visibility,
        taskPage,
        coveragePage,
        breakPage,
        targetPage,
        warningPage,
        historyPage,
        historyId: q.history || "",
        history,
        historyCount,
        sourceFingerprint: s.fingerprint,
        profiles: s.profiles.map((p) => ({
          id: p.id,
          name: p.displayName,
          linked: !!p.userId,
          active: p.active,
          recipient:
            !!p.userId &&
            p.active &&
            s.memberships.some(
              (m) =>
                m.userId === p.userId &&
                m.active &&
                m.user.active &&
                m.roles.length &&
                (visibility !== "CLINICAL" || can(m, "chart")),
            ),
        })),
        functions: s.functions.map((f) => ({ id: f.id, name: f.name, active: f.active })),
        locations: s.locations,
        providers: s.memberships
          .filter((m) => m.active && m.user.active && m.roles.includes("OPTOMETRIST"))
          .map((m) => ({ id: m.userId, name: m.user.name })),
        shiftReferences: s.coverage.map((c) => ({
          id: c.id,
          staffId: c.staffId,
          functionId: c.functionId,
          locationId: c.locationId,
          start: c.startsAt.toISOString(),
          end: c.endsAt.toISOString(),
        })),
        shiftOptions: s.coverage
          .filter((c) => overlap(c, day) && !c.cancelled)
          .map((c) => ({
            id: c.id,
            staffId: c.staffId,
            functionId: c.functionId,
            locationId: c.locationId,
            start: c.startsAt.toISOString(),
            end: c.endsAt.toISOString(),
            eligible: eligible(s, c),
          })),
        coverage: coverage.slice((coveragePage - 1) * 20, coveragePage * 20).map((c) => {
          const t = s.teams.find((t) => t.coverageId === c.id),
            provider = t?.providerId ? s.memberships.find((m) => m.userId === t.providerId) : null;
          return {
            id: c.id,
            staffId: c.staffId,
            functionId: c.functionId,
            locationId: c.locationId,
            start: c.startsAt.toISOString(),
            end: c.endsAt.toISOString(),
            cancelled: c.cancelled,
            team: t
              ? {
                  id: t.id,
                  version: t.version,
                  providerId: t.providerId,
                  actorName: t.actorName,
                  updatedAt: t.updatedAt.toISOString(),
                }
              : null,
            providerName: provider?.user.name || "Clinic-wide",
            needsReview:
              !!t?.providerId &&
              (!provider?.active ||
                !provider.user.active ||
                !provider.roles.includes("OPTOMETRIST") ||
                !eligible(s, c)),
          };
        }),
        coverageCount: coverage.length,
        breaks: breaks.slice((breakPage - 1) * 20, breakPage * 20).map((b) => ({
          ...b,
          startsAt: b.startsAt.toISOString(),
          endsAt: b.endsAt.toISOString(),
          createdAt: b.createdAt.toISOString(),
          updatedAt: b.updatedAt.toISOString(),
          issues: b.cancelled ? [] : breakProblems(s, b),
        })),
        breakCount: breaks.length,
        targets: targets.slice((targetPage - 1) * 20, targetPage * 20).map((t) => ({
          ...t,
          createdAt: t.createdAt.toISOString(),
          updatedAt: t.updatedAt.toISOString(),
        })),
        targetCount: targets.length,
        warnings: warnings.slice((warningPage - 1) * 20, warningPage * 20),
        warningCount: warnings.length,
        tasks,
        taskCount,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export type CapacityWorkspace = Awaited<ReturnType<typeof capacityWorkspace>>;

import { createHash } from "node:crypto";
import { Prisma, type StaffLeave } from "@prisma/client";
import { authorize, audit, can, type Context } from "../auth";
import { inPractice, type Tx } from "../db";
import { assertWorkStaff } from "../work/access";
import { todayKey } from "../format";
import { localInstant, shiftDay, period, daySchema } from "../scheduling/calendar";
import { planInput, shiftInput, type PlannedShift } from "./planning-contract";
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const overlaps = (a: { startsAt: Date; endsAt: Date }, b: { startsAt: Date; endsAt: Date }) =>
  +a.startsAt < +b.endsAt && +a.endsAt > +b.startsAt;
const page = (s?: string) => Math.min(100000, Math.max(1, Number(s) || 1)) | 0;
function interval(start: string, end: string, timezone: string, maxDays = 90) {
  const startsAt = localInstant(start, timezone),
    endsAt = localInstant(end, timezone);
  if (+endsAt <= +startsAt || +endsAt - +startsAt > maxDays * 86400000)
    throw new Error(`End must follow start, within ${maxDays} days.`);
  return { startsAt, endsAt };
}
function week(value: string) {
  daySchema.parse(value);
  if (period(value, "week").start !== value)
    throw new Error("Choose the Monday starting the roster week.");
  return value;
}
async function staffAccess(tx: Tx, ctx: Context, staffId: string) {
  const p = await tx.staffProfile.findFirst({ where: { practiceId: ctx.practiceId, id: staffId } });
  if (!p || (!can(ctx, "settings") && p.userId !== ctx.userId))
    throw new Error("You may only manage your own availability and leave.");
  return p;
}
export async function staffingAbsences(tx: Tx, practiceId: string, start: Date, end: Date) {
  const [leave, availability] = await Promise.all([
    tx.staffLeave.findMany({
      where: {
        practiceId,
        status: { in: ["REQUESTED", "APPROVED"] },
        startsAt: { lt: end },
        endsAt: { gt: start },
      },
      select: {
        id: true,
        staffId: true,
        startsAt: true,
        endsAt: true,
        status: true,
        version: true,
      },
      orderBy: { id: "asc" },
    }),
    tx.staffAvailability.findMany({
      where: { practiceId, cancelled: false, startsAt: { lt: end }, endsAt: { gt: start } },
      select: { id: true, staffId: true, startsAt: true, endsAt: true, kind: true, version: true },
      orderBy: { id: "asc" },
    }),
  ]);
  return { leave, availability };
}
export function absenceFlags(
  source: Awaited<ReturnType<typeof staffingAbsences>>,
  staffId: string,
  span: { startsAt: Date; endsAt: Date },
) {
  return {
    approved: source.leave.some(
      (l) => l.staffId === staffId && l.status === "APPROVED" && overlaps(l, span),
    ),
    requested: source.leave.some(
      (l) => l.staffId === staffId && l.status === "REQUESTED" && overlaps(l, span),
    ),
    unavailable: source.availability.some(
      (a) => a.staffId === staffId && a.kind === "UNAVAILABLE" && overlaps(a, span),
    ),
  };
}
async function source(tx: Tx, ctx: Context, weekOn: string) {
  const start = localInstant(weekOn + "T00:00", ctx.timezone),
    end = localInstant(shiftDay(weekOn, 8) + "T00:00", ctx.timezone);
  const [profiles, functions, locations, memberships, coverage, absences] = await Promise.all([
    tx.staffProfile.findMany({ where: { practiceId: ctx.practiceId }, orderBy: { id: "asc" } }),
    tx.staffFunction.findMany({ where: { practiceId: ctx.practiceId }, orderBy: { id: "asc" } }),
    tx.location.findMany({
      where: { practiceId: ctx.practiceId },
      select: { id: true, name: true },
      orderBy: { id: "asc" },
    }),
    tx.membership.findMany({
      where: { practiceId: ctx.practiceId },
      select: { userId: true, active: true, user: { select: { active: true } } },
      orderBy: { id: "asc" },
    }),
    tx.coverageAssignment.findMany({
      where: {
        practiceId: ctx.practiceId,
        startsAt: { lt: end },
        endsAt: { gt: start },
        cancelled: false,
      },
      orderBy: { id: "asc" },
    }),
    staffingAbsences(tx, ctx.practiceId, start, end),
  ]);
  return { profiles, functions, locations, memberships, coverage, ...absences };
}
type Source = Awaited<ReturnType<typeof source>>;
function evaluate(
  ctx: Context,
  weekOn: string,
  shifts: PlannedShift[],
  s: Source,
  rosterId?: string,
) {
  const blockers: string[] = [],
    warnings: string[] = [],
    end = shiftDay(weekOn, 7),
    keys = new Set<string>();
  const spans = shifts.map((shift) => ({
    ...shift,
    ...interval(shift.start, shift.end, ctx.timezone, 1),
  }));
  for (const a of spans) {
    if (keys.has(a.key)) throw new Error("Each draft shift needs a unique identity.");
    keys.add(a.key);
    if (a.start.slice(0, 10) < weekOn || a.start.slice(0, 10) >= end || a.end > end + "T23:59")
      throw new Error("Shifts must start in this week and finish by the following Monday.");
    const p = s.profiles.find((p) => p.id === a.staffId),
      f = s.functions.find((f) => f.id === a.functionId),
      l = s.locations.find((l) => l.id === a.locationId);
    if (!p || !f || !l) throw new Error("Choose staff, duties and locations in this practice.");
    const label = p.displayName + " · " + a.start.replace("T", " ");
    if (
      !p.active ||
      !p.functionIds.includes(a.functionId) ||
      !p.locationIds.includes(a.locationId) ||
      !f.active ||
      (p.userId && !s.memberships.some((m) => m.userId === p.userId && m.active && m.user.active))
    )
      blockers.push(label + ": staff eligibility needs review.");
    if (spans.some((b) => b.key !== a.key && b.staffId === a.staffId && overlaps(a, b)))
      blockers.push(label + ": overlapping draft shifts.");
    if (
      s.coverage.some(
        (b) => !(rosterId && b.rosterId === rosterId) && b.staffId === a.staffId && overlaps(a, b),
      )
    )
      blockers.push(label + ": conflicts with existing coverage, including other locations.");
    const flags = absenceFlags(s, a.staffId, a);
    if (flags.approved) blockers.push(label + ": approved leave overlaps.");
    if (flags.unavailable) blockers.push(label + ": recorded unavailability overlaps.");
    if (flags.requested) warnings.push(label + ": leave request awaits a decision.");
  }
  return {
    blockers: [...new Set(blockers)],
    warnings: [...new Set(warnings)],
    spans,
    fingerprint: hash({ weekOn, shifts, rosterId, timezone: ctx.timezone, s }),
  };
}
async function leaveReview(tx: Tx, ctx: Context, leave: StaffLeave) {
  const coverage = await tx.coverageAssignment.findMany({
    where: {
      practiceId: ctx.practiceId,
      staffId: leave.staffId,
      cancelled: false,
      startsAt: { lt: leave.endsAt },
      endsAt: { gt: leave.startsAt },
    },
    orderBy: { id: "asc" },
  });
  return { conflictCount: coverage.length, fingerprint: hash({ leave, coverage }) };
}
export async function savePlanning(ctx: Context, input: unknown) {
  await authorize(ctx, "patients");
  const d = planInput.parse(input),
    manager = can(ctx, "settings");
  if (["TEMPLATE", "DRAFT", "PUBLISH"].includes(d.kind)) await authorize(ctx, "settings");
  return inPractice(ctx.practiceId, async (tx) => {
    await assertWorkStaff(tx, ctx);
    if (d.kind === "LEAVE_DECISION")
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":pay-time"}))`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":staffing"}))`;
    if (d.kind === "AVAILABILITY" || d.kind === "LEAVE_REQUEST")
      await staffAccess(tx, ctx, d.staffId);
    let leave: StaffLeave | null = null;
    if (d.kind === "LEAVE_DECISION") {
      leave = await tx.staffLeave.findFirst({ where: { practiceId: ctx.practiceId, id: d.id } });
      if (!leave) throw new Error("Leave request unavailable.");
      await staffAccess(tx, ctx, leave.staffId);
      if (d.decision !== "WITHDRAWN" && !manager)
        throw new Error("A practice manager must decide leave requests.");
    }
    const fingerprint = hash(d),
      retry = await tx.staffingEvent.findUnique({
        where: {
          practiceId_operationKey: { practiceId: ctx.practiceId, operationKey: d.operationKey },
        },
      });
    if (retry) {
      if (retry.fingerprint !== fingerprint)
        throw new Error("This request key was used for different details.");
      const after = (retry.snapshot as { after?: { version?: number } }).after;
      return { id: retry.entityId, version: after?.version || 1 };
    }
    const stamp = { actorName: ctx.name, version: d.version + 1 };
    let saved: { id: string; version: number };
    let before: unknown = null;
    if (d.kind === "TEMPLATE") {
      const old = d.id
        ? await tx.shiftTemplate.findFirst({ where: { practiceId: ctx.practiceId, id: d.id } })
        : null;
      if (d.id ? !old || old.version !== d.version : d.version !== 0)
        throw new Error("Template changed. Reload before saving; your draft is kept.");
      if (
        !(await tx.staffFunction.findFirst({
          where: { practiceId: ctx.practiceId, id: d.functionId },
        })) ||
        !(await tx.location.findFirst({ where: { practiceId: ctx.practiceId, id: d.locationId } }))
      )
        throw new Error("Choose a duty and location in this practice.");
      if (d.startTime === d.endTime)
        throw new Error(
          "Choose different start and end times. Earlier end times mean an overnight shift.",
        );
      if (
        await tx.shiftTemplate.findFirst({
          where: {
            practiceId: ctx.practiceId,
            name: { equals: d.name, mode: "insensitive" },
            id: { not: d.id || "" },
          },
        })
      )
        throw new Error("A template with this name already exists.");
      const data = {
        name: d.name,
        functionId: d.functionId,
        locationId: d.locationId,
        weekdays: [...new Set(d.weekdays)].sort(),
        startTime: d.startTime,
        endTime: d.endTime,
        active: d.active,
        ...stamp,
      };
      before = old;
      saved = old
        ? await tx.shiftTemplate.update({ where: { id: old.id }, data })
        : await tx.shiftTemplate.create({ data: { practiceId: ctx.practiceId, ...data } });
    } else if (d.kind === "DRAFT" || d.kind === "PUBLISH") {
      const weekOn = week(d.weekOn),
        old = await tx.staffRoster.findUnique({
          where: { practiceId_weekOn: { practiceId: ctx.practiceId, weekOn } },
        });
      if ((old?.version || 0) !== d.version)
        throw new Error("Roster changed. Reload before saving; your draft is kept.");
      const shifts =
          d.kind === "DRAFT"
            ? d.shifts
            : shiftInput
                .array()
                .max(200)
                .parse(old?.draft || []),
        s = await source(tx, ctx, weekOn),
        review = evaluate(ctx, weekOn, shifts, s, old?.id);
      before = old;
      if (d.kind === "PUBLISH") {
        if (!old) throw new Error("Save a draft before publishing.");
        if (d.sourceFingerprint !== review.fingerprint)
          throw new Error(
            "Coverage, leave or availability changed. Refresh and review before publishing.",
          );
        if (review.blockers.length)
          throw new Error("Resolve roster conflicts before publishing: " + review.blockers[0]);
        if (review.warnings.length && !d.warningsAcknowledged)
          throw new Error("Acknowledge pending leave requests before publishing.");
        const revision = old.publishedRevision + 1;
        const oldAssignments = await tx.coverageAssignment.findMany({
          where: { practiceId: ctx.practiceId, rosterId: old.id },
        });
        for (const a of oldAssignments.filter(
          (a) => !a.cancelled && !shifts.some((s) => s.key === a.shiftKey),
        )) {
          const after = await tx.coverageAssignment.update({
            where: { id: a.id },
            data: { cancelled: true, version: a.version + 1, actorName: ctx.name },
          });
          await tx.staffingEvent.create({
            data: {
              practiceId: ctx.practiceId,
              entityId: a.id,
              kind: "ROSTER_COVERAGE",
              operationKey: d.operationKey + ":" + a.id,
              fingerprint,
              snapshot: json({ before: a, after }),
              reason: d.reason,
              actorId: ctx.userId,
              actorName: ctx.name,
            },
          });
        }
        for (const a of review.spans) {
          const prior = oldAssignments.find((p) => p.shiftKey === a.key),
            data = {
              staffId: a.staffId,
              functionId: a.functionId,
              locationId: a.locationId,
              startsAt: a.startsAt,
              endsAt: a.endsAt,
              cancelled: false,
              version: prior ? prior.version + 1 : 1,
              actorName: ctx.name,
            };
          const after = prior
            ? await tx.coverageAssignment.update({ where: { id: prior.id }, data })
            : await tx.coverageAssignment.create({
                data: { practiceId: ctx.practiceId, rosterId: old.id, shiftKey: a.key, ...data },
              });
          await tx.staffingEvent.create({
            data: {
              practiceId: ctx.practiceId,
              entityId: after.id,
              kind: "ROSTER_COVERAGE",
              operationKey: d.operationKey + ":" + after.id,
              fingerprint,
              snapshot: json({ before: prior, after }),
              reason: d.reason,
              actorId: ctx.userId,
              actorName: ctx.name,
            },
          });
        }
        const snapshot = shifts.map((a) => ({
          ...a,
          staffName: s.profiles.find((p) => p.id === a.staffId)!.displayName,
          functionName: s.functions.find((f) => f.id === a.functionId)!.name,
          locationName: s.locations.find((l) => l.id === a.locationId)!.name,
        }));
        await tx.rosterPublication.create({
          data: {
            practiceId: ctx.practiceId,
            rosterId: old.id,
            revision,
            snapshot: json({ timezone: ctx.timezone, shifts: snapshot }),
            sourceFingerprint: review.fingerprint,
            actorName: ctx.name,
          },
        });
        saved = await tx.staffRoster.update({
          where: { id: old.id },
          data: { publishedRevision: revision, ...stamp },
        });
      } else
        saved = old
          ? await tx.staffRoster.update({
              where: { id: old.id },
              data: { draft: json(shifts), ...stamp },
            })
          : await tx.staffRoster.create({
              data: { practiceId: ctx.practiceId, weekOn, draft: json(shifts), ...stamp },
            });
    } else if (d.kind === "AVAILABILITY") {
      const old = d.id
        ? await tx.staffAvailability.findFirst({ where: { practiceId: ctx.practiceId, id: d.id } })
        : null;
      if (d.id ? !old || old.version !== d.version : d.version !== 0)
        throw new Error("Availability changed. Reload before saving; your draft is kept.");
      if (old && old.staffId !== d.staffId) throw new Error("Staff identity cannot change.");
      if (!old && d.cancelled)
        throw new Error("Only an existing availability record may be cancelled.");
      const span = interval(d.start, d.end, ctx.timezone);
      before = old;
      const data = {
        staffId: d.staffId,
        ...span,
        kind: d.availability,
        cancelled: d.cancelled,
        ...stamp,
      };
      saved = old
        ? await tx.staffAvailability.update({ where: { id: old.id }, data })
        : await tx.staffAvailability.create({ data: { practiceId: ctx.practiceId, ...data } });
    } else if (d.kind === "LEAVE_REQUEST") {
      if (d.version !== 0) throw new Error("Create a new leave request.");
      const p = await staffAccess(tx, ctx, d.staffId);
      if (!p.active) throw new Error("Leave requests require active employment.");
      saved = await tx.staffLeave.create({
        data: {
          practiceId: ctx.practiceId,
          staffId: d.staffId,
          ...interval(d.start, d.end, ctx.timezone),
          requestNote: d.note,
          ...stamp,
        },
      });
    } else {
      if (!leave || leave.version !== d.version)
        throw new Error("Leave request changed. Reload before deciding.");
      if (
        (d.decision === "WITHDRAWN" && leave.status !== "REQUESTED") ||
        (["APPROVED", "REJECTED"].includes(d.decision) && leave.status !== "REQUESTED") ||
        (d.decision === "CANCELLED" && leave.status !== "APPROVED")
      )
        throw new Error("This leave decision is not available from the current status.");
      const review = await leaveReview(tx, ctx, leave);
      if (review.fingerprint !== d.sourceFingerprint)
        throw new Error("Leave or coverage changed. Refresh and review again.");
      if (d.decision === "APPROVED") {
        const p = await tx.staffProfile.findFirst({
          where: { practiceId: ctx.practiceId, id: leave.staffId, active: true },
        });
        if (!p) throw new Error("Review inactive staff before approving leave.");
        if (review.conflictCount && !d.conflictsAcknowledged)
          throw new Error("Acknowledge affected coverage before approving leave.");
      }
      await tx.$executeRaw`SELECT set_config('app.time_clock_user_id',${ctx.userId},true)`;
      if (manager)
        await tx.$executeRaw`SELECT set_config('app.timekeeping_manager_id',${ctx.userId},true)`;
      before = leave;
      saved = await tx.staffLeave.update({
        where: { id: leave.id },
        data: { status: d.decision, decisionReason: d.reason, ...stamp },
      });
    }
    await tx.staffingEvent.create({
      data: {
        practiceId: ctx.practiceId,
        entityId: saved.id,
        kind: d.kind,
        operationKey: d.operationKey,
        fingerprint,
        snapshot: json({ before, after: saved }),
        reason: d.reason,
        actorId: ctx.userId,
        actorName: ctx.name,
      },
    });
    await audit(tx, ctx, "STAFFING_" + d.kind, "Staffing", saved.id, { version: saved.version });
    return { id: saved.id, version: saved.version };
  });
}
export async function planningWorkspace(ctx: Context, q: Record<string, string> = {}) {
  await authorize(ctx, "patients");
  const weekOn = period(daySchema.parse(q.week || todayKey(ctx.timezone)), "week").start,
    manager = can(ctx, "settings"),
    leavePage = page(q.leavePage),
    availabilityPage = page(q.availabilityPage),
    publicationPage = page(q.publicationPage),
    historyPage = page(q.historyPage);
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await assertWorkStaff(tx, ctx);
      const s = await source(tx, ctx, weekOn),
        roster = await tx.staffRoster.findUnique({
          where: { practiceId_weekOn: { practiceId: ctx.practiceId, weekOn } },
        }),
        own = s.profiles.find((p) => p.userId === ctx.userId);
      const draft = manager ? shiftInput.array().parse(roster?.draft || []) : [],
        review = manager ? evaluate(ctx, weekOn, draft, s, roster?.id) : null;
      const pubWhere = { practiceId: ctx.practiceId, rosterId: roster?.id || "" },
        publicationCount = await tx.rosterPublication.count({ where: pubWhere });
      const publications = await tx.rosterPublication.findMany({
        where: pubWhere,
        orderBy: { revision: "desc" },
        skip: (publicationPage - 1) * 20,
        take: 20,
      });
      const selectedRevision = q.revision ? Number(q.revision) : roster?.publishedRevision;
      const published = selectedRevision
        ? await tx.rosterPublication.findFirst({
            where: { ...pubWhere, revision: selectedRevision },
          })
        : null;
      if (q.revision && !published) throw new Error("Published roster unavailable.");
      const staffId = manager ? q.staff || "" : own?.id || "none";
      if (manager && q.staff && !s.profiles.some((p) => p.id === q.staff))
        throw new Error("Staff profile unavailable.");
      const peopleWhere = { practiceId: ctx.practiceId, ...(staffId ? { staffId } : {}) };
      const leaveWhere = {
        ...peopleWhere,
        ...(q.leaveState &&
        ["REQUESTED", "APPROVED", "REJECTED", "WITHDRAWN", "CANCELLED"].includes(q.leaveState)
          ? { status: q.leaveState }
          : {}),
      };
      const leave = await tx.staffLeave.findMany({
        where: leaveWhere,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (leavePage - 1) * 20,
        take: 20,
      });
      const leaveCount = await tx.staffLeave.count({ where: leaveWhere });
      const availabilityWhere = {
        ...peopleWhere,
        startsAt: { lt: localInstant(shiftDay(weekOn, 7) + "T00:00", ctx.timezone) },
        endsAt: { gt: localInstant(weekOn + "T00:00", ctx.timezone) },
      };
      const availability = await tx.staffAvailability.findMany({
        where: availabilityWhere,
        orderBy: [{ startsAt: "asc" }, { id: "asc" }],
        skip: (availabilityPage - 1) * 20,
        take: 20,
      });
      const availabilityCount = await tx.staffAvailability.count({ where: availabilityWhere });
      let history: {
          id: string;
          kind: string;
          reason: string;
          actorName: string;
          createdAt: string;
        }[] = [],
        historyCount = 0;
      if (q.history) {
        const l = await tx.staffLeave.findFirst({
            where: { practiceId: ctx.practiceId, id: q.history },
          }),
          a = await tx.staffAvailability.findFirst({
            where: { practiceId: ctx.practiceId, id: q.history },
          });
        if (l || a) await staffAccess(tx, ctx, (l || a)!.staffId);
        else if (
          !manager ||
          (!(await tx.shiftTemplate.findFirst({
            where: { practiceId: ctx.practiceId, id: q.history },
          })) &&
            !(await tx.staffRoster.findFirst({
              where: { practiceId: ctx.practiceId, id: q.history },
            })))
        )
          throw new Error("Planning history unavailable.");
        const eventsWhere = { practiceId: ctx.practiceId, entityId: q.history };
        historyCount = await tx.staffingEvent.count({ where: eventsWhere });
        history = (
          await tx.staffingEvent.findMany({
            where: eventsWhere,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            skip: (historyPage - 1) * 20,
            take: 20,
          })
        ).map((e) => ({
          id: e.id,
          kind: e.kind,
          reason: e.reason,
          actorName: e.actorName,
          createdAt: e.createdAt.toISOString(),
        }));
      }
      const templates = manager
        ? await tx.shiftTemplate.findMany({
            where: { practiceId: ctx.practiceId },
            orderBy: { name: "asc" },
          })
        : [];
      const storedPublication = published
        ? Array.isArray(published.snapshot)
          ? { timezone: null, shifts: published.snapshot }
          : (published.snapshot as { timezone: string; shifts: Prisma.JsonValue })
        : null;
      return {
        weekOn,
        timezone: ctx.timezone,
        manager,
        ownId: own?.id,
        selectedStaff: staffId,
        leaveState: q.leaveState || "",
        leavePage,
        availabilityPage,
        publicationPage,
        historyPage,
        historyId: q.history || "",
        history,
        historyCount,
        profiles: s.profiles.map((p) => ({
          id: p.id,
          name: p.displayName,
          active: p.active,
          self: p.userId === ctx.userId,
        })),
        functions: s.functions.map((f) => ({ id: f.id, name: f.name, active: f.active })),
        locations: s.locations,
        roster: roster
          ? {
              id: roster.id,
              version: manager ? roster.version : 0,
              publishedRevision: roster.publishedRevision,
            }
          : null,
        draft,
        review: review
          ? {
              blockers: review.blockers,
              warnings: review.warnings,
              fingerprint: review.fingerprint,
            }
          : null,
        currentWarnings: s.coverage
          .filter((c) => c.rosterId === roster?.id)
          .filter((c) => {
            const p = s.profiles.find((p) => p.id === c.staffId),
              f = s.functions.find((f) => f.id === c.functionId),
              a = absenceFlags(s, c.staffId, c);
            return (
              a.approved ||
              a.unavailable ||
              !p?.active ||
              !f?.active ||
              !p.functionIds.includes(c.functionId) ||
              !p.locationIds.includes(c.locationId) ||
              (p.userId &&
                !s.memberships.some((m) => m.userId === p.userId && m.active && m.user.active))
            );
          })
          .map((c) => ({
            id: c.id,
            name: s.profiles.find((p) => p.id === c.staffId)?.displayName || "Staff member",
            startsAt: c.startsAt.toISOString(),
          })),
        published: published
          ? {
              revision: published.revision,
              actorName: published.actorName,
              createdAt: published.createdAt.toISOString(),
              timezone: storedPublication!.timezone,
              shifts: storedPublication!.shifts as unknown as (PlannedShift & {
                staffName: string;
                functionName: string;
                locationName: string;
              })[],
            }
          : null,
        publications: publications.map((p) => ({
          revision: p.revision,
          actorName: p.actorName,
          createdAt: p.createdAt.toISOString(),
        })),
        publicationCount,
        templates: templates.map((t) => ({
          ...t,
          createdAt: t.createdAt.toISOString(),
          updatedAt: t.updatedAt.toISOString(),
        })),
        leave: await Promise.all(
          leave.map(async (l) => ({
            ...l,
            startsAt: l.startsAt.toISOString(),
            endsAt: l.endsAt.toISOString(),
            createdAt: l.createdAt.toISOString(),
            updatedAt: l.updatedAt.toISOString(),
            review: await leaveReview(tx, ctx, l),
          })),
        ),
        leaveCount,
        availability: availability.map((a) => ({
          ...a,
          startsAt: a.startsAt.toISOString(),
          endsAt: a.endsAt.toISOString(),
          createdAt: a.createdAt.toISOString(),
          updatedAt: a.updatedAt.toISOString(),
          affectedCoverage: s.coverage.filter((c) => c.staffId === a.staffId && overlaps(c, a))
            .length,
        })),
        availabilityCount,
        gaps: period(weekOn, "week").days.map((date) => ({
          date,
          duties: s.functions
            .filter(
              (f) =>
                f.active &&
                !s.coverage.some(
                  (c) =>
                    c.functionId === f.id &&
                    overlaps(c, {
                      startsAt: localInstant(date + "T00:00", ctx.timezone),
                      endsAt: localInstant(shiftDay(date, 1) + "T00:00", ctx.timezone),
                    }) &&
                    !absenceFlags(s, c.staffId, c).approved &&
                    !absenceFlags(s, c.staffId, c).unavailable &&
                    s.profiles.some(
                      (p) =>
                        p.id === c.staffId &&
                        p.active &&
                        p.functionIds.includes(c.functionId) &&
                        p.locationIds.includes(c.locationId) &&
                        (!p.userId ||
                          s.memberships.some(
                            (m) => m.userId === p.userId && m.active && m.user.active,
                          )),
                    ),
                ),
            )
            .map((f) => f.name),
        })),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export type PlanningWorkspace = Awaited<ReturnType<typeof planningWorkspace>>;

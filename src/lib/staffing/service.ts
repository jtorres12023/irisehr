import { capacityDay } from "./capacity-service";
import { staffingAbsences, absenceFlags } from "./planning-service";
import { formatInTimeZone } from "date-fns-tz";
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { authorize, audit, can, type Context } from "../auth";
import { inPractice } from "../db";
import { assertWorkStaff } from "../work/access";
import { todayKey } from "../format";
import { daySchema, localInstant, shiftDay } from "../scheduling/calendar";
import { staffingInput } from "./contract";
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
export async function saveStaffing(ctx: Context, input: unknown) {
  await authorize(ctx, "settings");
  const d = staffingInput.parse(input),
    fingerprint = createHash("sha256").update(JSON.stringify(d)).digest("hex");
  return inPractice(ctx.practiceId, async (tx) => {
    await assertWorkStaff(tx, ctx);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.practiceId + ":staffing"}))`;
    const retry = await tx.staffingEvent.findUnique({
      where: {
        practiceId_operationKey: { practiceId: ctx.practiceId, operationKey: d.operationKey },
      },
    });
    if (retry) {
      if (retry.fingerprint !== fingerprint)
        throw new Error("This request key was used for different details.");
      return { id: retry.entityId };
    }
    const where = { practiceId: ctx.practiceId, id: d.id || "" };
    const old =
      d.kind === "PROFILE"
        ? await tx.staffProfile.findFirst({ where })
        : d.kind === "FUNCTION"
          ? await tx.staffFunction.findFirst({ where })
          : await tx.coverageAssignment.findFirst({ where });
    if (d.id ? !old || old.version !== d.version : d.version !== 0)
      throw new Error("Staffing changed. Refresh before editing again; your draft has been kept.");
    const stamp = { actorName: ctx.name, version: old ? old.version + 1 : 1 };
    let saved;
    if (d.kind === "PROFILE") {
      if (old && "userId" in old && old.userId !== d.userId)
        throw new Error("The linked staff account cannot be changed.");
      if (
        !old &&
        d.userId &&
        !(await tx.membership.findFirst({
          where: {
            practiceId: ctx.practiceId,
            userId: d.userId,
            active: true,
            user: { active: true },
          },
        }))
      )
        throw new Error("Choose an active account in this practice.");
      const functions = await tx.staffFunction.findMany({
        where: { practiceId: ctx.practiceId, id: { in: d.functionIds } },
      });
      const locations = await tx.location.count({
        where: { practiceId: ctx.practiceId, id: { in: d.locationIds } },
      });
      if (
        functions.length !== new Set(d.functionIds).size ||
        locations !== new Set(d.locationIds).size
      )
        throw new Error("Choose functions and locations in this practice.");
      // Inactive duties already on a profile may be retained for historical visibility.
      if (
        functions.some(
          (f) => !f.active && !(old && "functionIds" in old && old.functionIds.includes(f.id)),
        )
      )
        throw new Error("Choose active job functions.");
      if (
        d.userId &&
        (await tx.staffProfile.findFirst({
          where: { practiceId: ctx.practiceId, userId: d.userId, id: { not: d.id || "" } },
        }))
      )
        throw new Error("This account already has a staff profile.");
      const data = {
        displayName: d.displayName,
        userId: d.userId,
        active: d.active,
        functionIds: [...new Set(d.functionIds)],
        locationIds: [...new Set(d.locationIds)],
        ...stamp,
      };
      saved = old
        ? await tx.staffProfile.update({ where: { id: old.id }, data })
        : await tx.staffProfile.create({ data: { practiceId: ctx.practiceId, ...data } });
    } else if (d.kind === "FUNCTION") {
      if (
        await tx.staffFunction.findFirst({
          where: {
            practiceId: ctx.practiceId,
            name: { equals: d.name, mode: "insensitive" },
            id: { not: d.id || "" },
          },
        })
      )
        throw new Error("A job function with this name already exists.");
      const data = { name: d.name, active: d.active, ...stamp };
      saved = old
        ? await tx.staffFunction.update({ where: { id: old.id }, data })
        : await tx.staffFunction.create({ data: { practiceId: ctx.practiceId, ...data } });
    } else {
      if (old && "rosterId" in old && old.rosterId)
        throw new Error("Edit this assignment in its weekly roster, then publish a revision.");
      const startsAt = localInstant(d.start, ctx.timezone),
        endsAt = localInstant(d.end, ctx.timezone);
      if (+endsAt <= +startsAt || +endsAt - +startsAt > 86400000)
        throw new Error("Coverage must end after it starts and last at most 24 hours.");
      if (d.cancelled && !old)
        throw new Error("Only an existing coverage assignment can be cancelled.");
      if (!d.cancelled) {
        const absences = await staffingAbsences(tx, ctx.practiceId, startsAt, endsAt),
          flags = absenceFlags(absences, d.staffId, { startsAt, endsAt });
        if (flags.approved || flags.unavailable)
          throw new Error("Approved leave or recorded unavailability overlaps this coverage.");
        const p = await tx.staffProfile.findFirst({
          where: { practiceId: ctx.practiceId, id: d.staffId, active: true },
        });
        if (!p || !p.functionIds.includes(d.functionId) || !p.locationIds.includes(d.locationId))
          throw new Error("Choose active staff eligible for this function and location.");
        if (
          p.userId &&
          !(await tx.membership.findFirst({
            where: {
              practiceId: ctx.practiceId,
              userId: p.userId,
              active: true,
              user: { active: true },
            },
          }))
        )
          throw new Error("The linked staff account is inactive; review this profile.");
        if (
          !(await tx.staffFunction.findFirst({
            where: { practiceId: ctx.practiceId, id: d.functionId, active: true },
          }))
        )
          throw new Error("Choose an active job function.");
        if (
          await tx.coverageAssignment.findFirst({
            where: {
              practiceId: ctx.practiceId,
              staffId: d.staffId,
              id: { not: d.id || "" },
              cancelled: false,
              startsAt: { lt: endsAt },
              endsAt: { gt: startsAt },
            },
          })
        )
          throw new Error(
            "This staff member already has overlapping coverage, including other locations.",
          );
      } else if (
        old &&
        "staffId" in old &&
        (old.staffId !== d.staffId ||
          old.functionId !== d.functionId ||
          old.locationId !== d.locationId ||
          +old.startsAt !== +startsAt ||
          +old.endsAt !== +endsAt)
      )
        throw new Error("Cancel the existing assignment without changing its details.");
      const data = {
        staffId: d.staffId,
        functionId: d.functionId,
        locationId: d.locationId,
        startsAt,
        endsAt,
        cancelled: d.cancelled,
        ...stamp,
      };
      saved = old
        ? await tx.coverageAssignment.update({ where: { id: old.id }, data })
        : await tx.coverageAssignment.create({ data: { practiceId: ctx.practiceId, ...data } });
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
    return { id: saved.id };
  });
}
const page = (s?: string) => Math.min(100000, Math.max(1, Number(s) || 1)) | 0;
export async function staffingWorkspace(ctx: Context, q: Record<string, string> = {}) {
  await authorize(ctx, "patients");
  const date = daySchema.parse(q.date || todayKey(ctx.timezone)),
    start = localInstant(date + "T00:00", ctx.timezone),
    end = localInstant(shiftDay(date, 1) + "T00:00", ctx.timezone);
  const manager = can(ctx, "settings"),
    p = page(q.page),
    rosterPage = page(q.rosterPage),
    historyPage = page(q.historyPage),
    scope = q.scope === "MINE" ? "MINE" : "TEAM",
    search = (q.q || "").trim().slice(0, 100);
  return inPractice(
    ctx.practiceId,
    async (tx) => {
      await assertWorkStaff(tx, ctx);
      const locations = await tx.location.findMany({
        where: { practiceId: ctx.practiceId },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      });
      if (q.location && !locations.some((l) => l.id === q.location))
        throw new Error("Location unavailable.");
      const functions = await tx.staffFunction.findMany({
        where: { practiceId: ctx.practiceId },
        orderBy: { name: "asc" },
      });
      const profiles = await tx.staffProfile.findMany({
        where: { practiceId: ctx.practiceId },
        orderBy: [{ displayName: "asc" }, { id: "asc" }],
      });
      const memberships = await tx.membership.findMany({
        where: { practiceId: ctx.practiceId },
        select: { userId: true, active: true, user: { select: { name: true, active: true } } },
      });
      const eligible = (s: (typeof profiles)[number]) =>
        s.active &&
        (!s.userId || memberships.some((m) => m.userId === s.userId && m.active && m.user.active));
      const rosterWhere = {
        practiceId: ctx.practiceId,
        startsAt: { lt: end },
        endsAt: { gt: start },
        ...(q.location ? { locationId: q.location } : {}),
        ...(scope === "MINE"
          ? { staffId: { in: profiles.filter((s) => s.userId === ctx.userId).map((s) => s.id) } }
          : {}),
        ...(q.cancelled === "yes" ? {} : { cancelled: false }),
      };
      const roster = await tx.coverageAssignment.findMany({
        where: rosterWhere,
        orderBy: [{ startsAt: "asc" }, { id: "asc" }],
        skip: (rosterPage - 1) * 20,
        take: 20,
      });
      const rosterCount = await tx.coverageAssignment.count({ where: rosterWhere });
      const covered = await tx.coverageAssignment.findMany({
        where: {
          practiceId: ctx.practiceId,
          cancelled: false,
          startsAt: { lt: end },
          endsAt: { gt: start },
          ...(q.location ? { locationId: q.location } : {}),
        },
        select: { staffId: true, functionId: true, locationId: true, startsAt: true, endsAt: true },
      });
      const absences = await staffingAbsences(tx, ctx.practiceId, start, end);
      const needsReview = (a: (typeof covered)[number] & { startsAt: Date; endsAt: Date }) => {
        const s = profiles.find((s) => s.id === a.staffId);
        return (
          absenceFlags(absences, a.staffId, a).approved ||
          absenceFlags(absences, a.staffId, a).unavailable ||
          !s ||
          !eligible(s) ||
          !s.functionIds.includes(a.functionId) ||
          !s.locationIds.includes(a.locationId) ||
          !functions.some((f) => f.id === a.functionId && f.active)
        );
      };
      const directory = profiles.filter(
        (s) =>
          (q.inactive === "yes" || s.active) &&
          (!search || s.displayName.toLowerCase().includes(search.toLowerCase())),
      );
      const selected = q.staff ? profiles.find((s) => s.id === q.staff) : undefined;
      if (q.staff && !selected) throw new Error("Staff profile unavailable.");
      const historyId = q.history || selected?.id;
      if (
        historyId &&
        !profiles.some((s) => s.id === historyId) &&
        !functions.some((f) => f.id === historyId) &&
        !(await tx.coverageAssignment.findFirst({
          where: { practiceId: ctx.practiceId, id: historyId },
        }))
      )
        throw new Error("Staffing history unavailable.");
      const events =
        manager && historyId
          ? await tx.staffingEvent.findMany({
              where: { practiceId: ctx.practiceId, entityId: historyId },
              orderBy: [{ createdAt: "desc" }, { id: "desc" }],
              skip: (historyPage - 1) * 20,
              take: 20,
            })
          : [];
      const eventCount =
        manager && historyId
          ? await tx.staffingEvent.count({
              where: { practiceId: ctx.practiceId, entityId: historyId },
            })
          : 0;
      const changes = (snapshot: Prisma.JsonValue) => {
        const record = snapshot as {
          before: Record<string, unknown> | null;
          after: Record<string, unknown>;
        };
        const labels: Record<string, string> = {
          displayName: "Work display name",
          userId: "Linked account",
          active: "Active",
          functionIds: "Job functions",
          locationIds: "Locations",
          name: "Function name",
          staffId: "Staff member",
          functionId: "Duty",
          locationId: "Location",
          startsAt: "Starts",
          endsAt: "Ends",
          cancelled: "Cancelled",
          version: "Revision",
        };
        const display = (key: string, value: unknown): string => {
          if (value === null || value === undefined) return "—";
          if (Array.isArray(value)) return value.map((v) => display(key, v)).join(", ") || "None";
          if (typeof value === "boolean") return value ? "Yes" : "No";
          if (key === "functionId" || key === "functionIds")
            return functions.find((f) => f.id === value)?.name || "Historical duty";
          if (key === "locationId" || key === "locationIds")
            return locations.find((l) => l.id === value)?.name || "Historical location";
          if (key === "staffId")
            return profiles.find((p) => p.id === value)?.displayName || "Historical staff";
          if (key === "userId")
            return memberships.find((m) => m.userId === value)?.user.name || "Historical account";
          if (key === "startsAt" || key === "endsAt")
            return formatInTimeZone(new Date(String(value)), ctx.timezone, "MMM d, yyyy h:mm a");
          return String(value);
        };
        return Object.entries(labels)
          .filter(
            ([key]) =>
              key in record.after &&
              JSON.stringify(record.before?.[key]) !== JSON.stringify(record.after[key]),
          )
          .map(([key, label]) => ({
            label,
            before: display(key, record.before?.[key]),
            after: display(key, record.after[key]),
          }));
      };
      const capacity = await capacityDay(tx, ctx, date, q.location || "");
      // DTOs omit account IDs and private change reasons for colleagues. No HR/contact/pay data is stored.
      return {
        capacity,
        historyId,
        includeInactive: q.inactive === "yes",
        includeCancelled: q.cancelled === "yes",
        date,
        timezone: ctx.timezone,
        manager,
        scope,
        search,
        location: q.location || "",
        page: p,
        rosterPage,
        historyPage,
        locations,
        functions: functions.map((f) => ({
          ...f,
          updatedAt: f.updatedAt.toISOString(),
          createdAt: f.createdAt.toISOString(),
        })),
        profiles: profiles.map((s) => ({
          id: s.id,
          displayName: s.displayName,
          active: s.active,
          eligible: eligible(s),
          functionIds: s.functionIds,
          locationIds: s.locationIds,
          version: s.version,
          actorName: s.actorName,
          updatedAt: s.updatedAt.toISOString(),
          self: s.userId === ctx.userId,
          ...(manager ? { userId: s.userId } : {}),
        })),
        directoryIds: directory.slice((p - 1) * 20, p * 20).map((s) => s.id),
        directoryCount: directory.length,
        selectedId: selected?.id,
        accounts: manager
          ? memberships
              .filter((m) => m.active && m.user.active)
              .map((m) => ({ userId: m.userId, name: m.user.name }))
          : [],
        roster: roster.map((a) => ({
          ...a,
          startsAt: a.startsAt.toISOString(),
          endsAt: a.endsAt.toISOString(),
          updatedAt: a.updatedAt.toISOString(),
          createdAt: a.createdAt.toISOString(),
          needsReview: needsReview(a),
          pendingLeave: absenceFlags(absences, a.staffId, a).requested,
        })),
        rosterCount,
        unassigned: functions
          .filter((f) => f.active && !covered.some((a) => a.functionId === f.id && !needsReview(a)))
          .map((f) => f.name),
        events: events.map((e) => ({
          id: e.id,
          kind: e.kind,
          reason: e.reason,
          actorName: e.actorName,
          createdAt: e.createdAt.toISOString(),
          changes: changes(e.snapshot),
        })),
        eventCount,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export type StaffingWorkspace = Awaited<ReturnType<typeof staffingWorkspace>>;

import { redirect } from "next/navigation";
import { staffingWorkspace } from "@/lib/staffing/service";
import { readinessSummaries } from "@/lib/readiness/service";
import { localInstant, shiftDay } from "@/lib/scheduling/calendar";
import Link from "next/link";
import { Plus, ArrowRight, ChevronDown, Users } from "lucide-react";
import type { AppointmentStatus } from "@prisma/client";
import { context, can } from "@/lib/auth";
import { inPractice } from "@/lib/db";
import { birthDate, date, time, todayKey } from "@/lib/format";
import { templates } from "@/lib/clinical";
import { PageHeading } from "@/components/ui";
import { ActionForm } from "@/components/forms";
import { OverviewFilters } from "@/components/overview-filters";
import { statusAction, encounterAction } from "@/app/actions";

const statusLabels: Record<AppointmentStatus, string> = {
  SCHEDULED: "Scheduled",
  CHECKED_IN: "Checked in",
  IN_PROGRESS: "In progress",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
  NO_SHOW: "No-show",
};

export default async function Overview({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await context();
  if (!can(ctx, "patients")) redirect("/time-clock");
  const q = await searchParams;
  const provider = typeof q.provider === "string" ? q.provider.slice(0, 128) : "";
  const location = typeof q.location === "string" ? q.location.slice(0, 128) : "";
  const filtered = !!(provider || location);
  const key = todayKey(ctx.timezone);
  const coverage = await staffingWorkspace(ctx, { date: key });
  const clinical = can(ctx, "readChart");
  const canSchedule = can(ctx, "schedule");
  const ownCharts = ctx.roles.includes("OPTOMETRIST");
  const data = await inPractice(ctx.practiceId, async (tx) => {
    const appointments = await tx.appointment.findMany({
      where: {
        practiceId: ctx.practiceId,
        startsAt: {
          gte: localInstant(key + "T00:00", ctx.timezone),
          lt: localInstant(shiftDay(key, 1) + "T00:00", ctx.timezone),
        },
      },
      include: {
        patient: { select: { id: true, firstName: true, lastName: true } },
        encounter: { select: { id: true } },
      },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
    });
    const memberships = await tx.membership.findMany({
      where: {
        practiceId: ctx.practiceId,
        OR: [
          { active: true, roles: { has: "OPTOMETRIST" } },
          { userId: { in: appointments.map((a) => a.providerId) } },
        ],
      },
      select: { user: { select: { id: true, name: true } } },
      orderBy: { user: { name: "asc" } },
    });
    const locations = await tx.location.findMany({
      where: { practiceId: ctx.practiceId },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    });
    const draftWhere = {
      practiceId: ctx.practiceId,
      status: "DRAFT" as const,
      ...(ownCharts ? { providerId: ctx.userId } : {}),
    };
    const drafts = clinical
      ? await tx.encounter.findMany({
          where: draftWhere,
          select: {
            id: true,
            template: true,
            clinicalOn: true,
            createdAt: true,
            updatedAt: true,
            appointment: { select: { startsAt: true } },
            patient: { select: { firstName: true, lastName: true } },
          },
          orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
          take: 5,
        })
      : [];
    const draftCount = clinical ? await tx.encounter.count({ where: draftWhere }) : 0;
    const imports = clinical
      ? await tx.instrumentImport.groupBy({
          by: ["status"],
          where: { practiceId: ctx.practiceId, status: { in: ["PENDING", "ERROR"] } },
          _count: { _all: true },
        })
      : [];
    const selected = appointments.filter(
      (a) => (!provider || a.providerId === provider) && (!location || a.locationId === location),
    );
    const preparation = clinical
      ? await readinessSummaries(
          tx,
          ctx.practiceId,
          selected.flatMap((a) => (a.encounter ? [a.encounter.id] : [])),
        )
      : [];
    return {
      preparation,
      appointments: selected,
      providers: memberships.map((m) => m.user),
      locations,
      drafts,
      draftCount,
      pendingImports: imports.find((i) => i.status === "PENDING")?._count._all ?? 0,
      importErrors: imports.find((i) => i.status === "ERROR")?._count._all ?? 0,
    };
  });
  const groups = [
    { status: "CHECKED_IN", id: "checked-in", label: "Checked in" },
    { status: "IN_PROGRESS", id: "in-progress", label: "In progress" },
    { status: "SCHEDULED", id: "scheduled", label: "Scheduled" },
  ].map((g) => ({ ...g, appointments: data.appointments.filter((a) => a.status === g.status) }));
  const active = groups.flatMap((g) => g.appointments);
  const closed = data.appointments.filter((a) =>
    ["COMPLETED", "CANCELLED", "NO_SHOW"].includes(a.status),
  );
  const total = data.appointments.filter((a) => a.status !== "CANCELLED").length;
  const checkedIn = groups[0].appointments.length,
    inProgress = groups[1].appointments.length;
  const coverageIssues =
    coverage.capacity.warnings.length +
    coverage.capacity.breakIssueCount +
    coverage.unassigned.length;
  const dayLabel = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: ctx.timezone,
  }).format(new Date());
  const calendarParams = new URLSearchParams({
    date: key,
    view: "day",
    ...(data.providers.some((p) => p.id === provider) ? { provider } : {}),
    ...(data.locations.some((l) => l.id === location) ? { location } : {}),
  });
  const calendarHref = "/schedule?" + calendarParams;
  const providerLabel = provider
    ? data.providers.find((p) => p.id === provider)?.name || "Unavailable provider"
    : "All providers";
  const locationLabel = location
    ? data.locations.find((l) => l.id === location)?.name || "Unavailable location"
    : "All locations";
  const appliedSummary = `${total} ${total === 1 ? "appointment" : "appointments"} today · ${providerLabel} · ${locationLabel}`;

  function appointmentRow(a: (typeof data.appointments)[number]) {
    const highlighted = a.status === "CHECKED_IN" || a.status === "IN_PROGRESS";
    const linkedChart = a.encounter && clinical;
    const canStart =
      !a.encounter && can(ctx, "chart") && ["SCHEDULED", "CHECKED_IN"].includes(a.status);
    const preparation = a.encounter
      ? data.preparation.find((r) => r.encounterId === a.encounter!.id)?.label
      : null;
    return (
      <article
        className={`overview-visit ${highlighted ? "is-active" : ""} ${closed.includes(a) ? "is-closed" : ""}`}
        key={a.id}
        aria-label={`${a.patient.firstName} ${a.patient.lastName}, ${statusLabels[a.status]}`}
      >
        <div className="overview-visit-time">
          <strong>{time(a.startsAt, ctx.timezone)}</strong>
          <span>{Math.round((a.endsAt.getTime() - a.startsAt.getTime()) / 60000)} min</span>
        </div>
        <div className="overview-visit-patient">
          <div className="overview-visit-identity">
            <Link className="overview-patient-name" href={`/patients/${a.patientId}`}>
              {a.patient.firstName} {a.patient.lastName}
            </Link>
            <Link
              className="overview-visit-details"
              href={`/appointments/${a.id}`}
              aria-label={`Visit details for ${a.patient.firstName} ${a.patient.lastName}`}
            >
              Visit details
            </Link>
          </div>
          <span>{a.reason}</span>
          <span className="overview-visit-context">
            {data.providers.find((p) => p.id === a.providerId)?.name || "Provider unavailable"}{" "}
            <span aria-hidden="true">·</span>{" "}
            {data.locations.find((l) => l.id === a.locationId)?.name || "Location unavailable"}
          </span>
          {preparation && <span className="overview-preparation">{preparation}</span>}
          {closed.includes(a) && <span>{statusLabels[a.status]}</span>}
        </div>
        <div className="overview-visit-action">
          {linkedChart ? (
            <Link
              className={`button ${highlighted ? "primary" : "secondary"} small`}
              href={`/encounters/${a.encounter!.id}`}
            >
              {a.status === "IN_PROGRESS" ? "Continue exam" : "Open chart"}
            </Link>
          ) : canStart ? (
            <ActionForm
              action={encounterAction}
              label="Start exam"
              variant={`${highlighted ? "primary" : "secondary"} small`}
            >
              <input type="hidden" name="patientId" value={a.patientId} />
              <input type="hidden" name="appointmentId" value={a.id} />
              <input type="hidden" name="template" value="COMPREHENSIVE" />
            </ActionForm>
          ) : a.status === "SCHEDULED" && canSchedule ? (
            <ActionForm action={statusAction} label="Check in" variant="secondary small">
              <input type="hidden" name="id" value={a.id} />
              <input type="hidden" name="status" value="CHECKED_IN" />
              <input type="hidden" name="version" value={a.version} />
            </ActionForm>
          ) : a.status === "CHECKED_IN" && canSchedule ? (
            <Link className="button primary small" href={`/appointments/${a.id}`}>
              Open visit
            </Link>
          ) : null}
        </div>
      </article>
    );
  }

  return (
    <div className="overview-page">
      <PageHeading
        eyebrow={dayLabel}
        title="Today"
        description={appliedSummary}
        action={
          canSchedule ? (
            <Link
              href={`${calendarHref}#new`}
              className={`button ${clinical ? "secondary" : "primary"}`}
            >
              <Plus size={17} /> New appointment
            </Link>
          ) : undefined
        }
      />
      <div className="overview-toolbar">
        <OverviewFilters
          key={JSON.stringify([ctx.practiceId, provider, location])}
          provider={provider}
          location={location}
          providers={data.providers}
          locations={data.locations}
          ownProvider={ownCharts ? ctx.userId : undefined}
          appliedSummary={appliedSummary}
        />
        {(process.env.IRIS_RUN_CONTEXT === "demo" || process.env.IRIS_HOSTED_DEMO === "1") && (
          <Link className="overview-demo-link" href="/demo">
            Sample workflows <ArrowRight size={13} aria-hidden="true" />
          </Link>
        )}
      </div>
      {(checkedIn > 0 ||
        inProgress > 0 ||
        data.draftCount > 0 ||
        data.pendingImports > 0 ||
        data.importErrors > 0 ||
        coverageIssues > 0) && (
        <nav className="overview-shortcuts" aria-label="Work shortcuts">
          {checkedIn > 0 && (
            <a className="is-ready" href="#checked-in">
              <strong>{checkedIn}</strong> checked in <ArrowRight size={14} aria-hidden="true" />
            </a>
          )}
          {inProgress > 0 && (
            <a className="is-ready" href="#in-progress">
              <strong>{inProgress}</strong> in progress <ArrowRight size={14} aria-hidden="true" />
            </a>
          )}
          {data.draftCount > 0 && (
            <a href="#open-charts">
              <strong>{data.draftCount}</strong> unfinished charts{" "}
              <ArrowRight size={14} aria-hidden="true" />
            </a>
          )}
          {data.pendingImports > 0 && (
            <Link href="/imports?status=PENDING">
              <strong>{data.pendingImports}</strong> results to review{" "}
              <ArrowRight size={14} aria-hidden="true" />
            </Link>
          )}
          {data.importErrors > 0 && (
            <Link className="has-issues" href="/imports?status=ERROR">
              <strong>{data.importErrors}</strong> import errors{" "}
              <ArrowRight size={14} aria-hidden="true" />
            </Link>
          )}
          {coverageIssues > 0 && (
            <Link className="has-issues" href="/staff/coverage">
              Coverage needs review <ArrowRight size={14} aria-hidden="true" />
            </Link>
          )}
        </nav>
      )}
      <div className={`overview-workspace ${clinical ? "" : "overview-workspace-single"}`}>
        <section className="overview-schedule card" aria-labelledby="appointments-title">
          <div className="overview-section-heading">
            <h2 id="appointments-title">Patient queue</h2>
            <Link href={calendarHref} className="text-link">
              View calendar
            </Link>
          </div>
          {active.length ? (
            groups
              .filter((g) => g.appointments.length)
              .map((g) => (
                <section className="overview-queue-group" key={g.id} aria-labelledby={g.id}>
                  <h3
                    className={`overview-group-heading ${g.status !== "SCHEDULED" ? "is-ready" : ""}`}
                    id={g.id}
                  >
                    {g.label}
                    <span>{g.appointments.length}</span>
                  </h3>
                  {g.appointments.map(appointmentRow)}
                </section>
              ))
          ) : (
            <div className="overview-empty">
              <h3>
                {closed.length
                  ? "Nothing left in this queue"
                  : filtered
                    ? "No visits match these filters"
                    : "No appointments today"}
              </h3>
              <p>
                {closed.length
                  ? "Completed, cancelled and missed visits are available below."
                  : filtered
                    ? "Choose another provider or location, or clear the filters."
                    : "Add an appointment or open the calendar to plan your day."}
              </p>
              {filtered && !closed.length && <Link href="/">Show all today's visits</Link>}
            </div>
          )}
          {closed.length > 0 && (
            <details className="overview-closed">
              <summary>
                Completed, cancelled and missed <span>{closed.length}</span>
              </summary>
              {closed.map(appointmentRow)}
            </details>
          )}
          <p className="overview-timezone">Today’s visits · Times in {ctx.timezone}</p>
        </section>
        {clinical && (
          <aside className="overview-attention" aria-label="Unfinished charting">
            <section className="overview-charts" aria-labelledby="open-charts">
              <div className="overview-section-heading">
                <h2 id="open-charts" tabIndex={-1}>
                  {ownCharts ? "Your open charts" : "Open charts"}
                  <span className="overview-count">{data.draftCount}</span>
                </h2>
              </div>
              <p className="overview-scope">
                {ownCharts
                  ? "Your unfinished exams, across all dates and locations."
                  : "Practice unfinished exams, across all dates and locations."}
              </p>
              {data.drafts.length ? (
                <div className="overview-chart-list">
                  {data.drafts.map((e) => (
                    <Link href={`/encounters/${e.id}`} key={e.id}>
                      <strong>
                        {e.patient.firstName} {e.patient.lastName}
                      </strong>
                      <span>{templates[e.template as keyof typeof templates] || e.template}</span>
                      <span>
                        {e.clinicalOn
                          ? `Visit ${birthDate(e.clinicalOn)}`
                          : e.appointment
                            ? `Visit ${date(e.appointment.startsAt, ctx.timezone)}`
                            : `Created ${date(e.createdAt, ctx.timezone)}`}
                      </span>
                      <span>
                        Edited {date(e.updatedAt, ctx.timezone)} · {time(e.updatedAt, ctx.timezone)}
                      </span>
                    </Link>
                  ))}
                </div>
              ) : (
                <p className="overview-quiet">No unfinished charts.</p>
              )}
              <Link className="overview-all-work" href="/work">
                View all work <ArrowRight size={14} aria-hidden="true" />
              </Link>
              {data.draftCount > data.drafts.length && (
                <p className="overview-quiet">Showing {data.drafts.length} most recently edited.</p>
              )}
            </section>
          </aside>
        )}
      </div>
      <details className="overview-coverage card">
        <summary>
          <span className="overview-coverage-title">
            <Users size={17} aria-hidden="true" />
            <strong>Staff coverage</strong>
            <span>
              {coverage.rosterCount} planned{" "}
              {coverage.rosterCount === 1 ? "assignment" : "assignments"}
            </span>
          </span>
          <span className="overview-coverage-disclosure">
            Details <ChevronDown size={15} aria-hidden="true" />
          </span>
        </summary>
        <div className="overview-coverage-body">
          <p className="overview-scope">
            Practice coverage for today · Planned assignments are separate from recorded attendance.
          </p>
          {coverage.roster.length ? (
            <ul>
              {coverage.roster.map((a) => (
                <li key={a.id}>
                  <strong>
                    {coverage.profiles.find((s) => s.id === a.staffId)?.displayName ||
                      "Staff member unavailable"}
                  </strong>
                  <span>
                    {coverage.functions.find((f) => f.id === a.functionId)?.name} ·{" "}
                    {coverage.locations.find((l) => l.id === a.locationId)?.name}
                    {a.needsReview ? " · Needs review" : ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p>No coverage assignments recorded today.</p>
          )}
          {coverage.rosterCount > coverage.roster.length && (
            <p>
              Showing {coverage.roster.length} of {coverage.rosterCount} assignments.
            </p>
          )}
          {coverageIssues > 0 && (
            <p className="overview-coverage-issues">
              {[
                coverage.capacity.warnings.length
                  ? `${coverage.capacity.warnings.length} coverage target gaps`
                  : "",
                coverage.capacity.breakIssueCount
                  ? `${coverage.capacity.breakIssueCount} breaks to review`
                  : "",
                coverage.unassigned.length ? `${coverage.unassigned.length} unassigned duties` : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
          <Link href="/staff/coverage">
            Open coverage board <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </div>
      </details>
    </div>
  );
}

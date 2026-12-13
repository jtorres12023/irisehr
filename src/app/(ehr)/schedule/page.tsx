import { appointmentWorkspace } from "@/lib/visits/service";
import { context, can } from "@/lib/auth";
import { todayKey } from "@/lib/format";
import { NoAccess } from "@/components/ui";
import { ScheduleWorkspace } from "@/components/schedule-workspace";
import { scheduleOptions, schedulingPatient } from "@/lib/scheduling/service";
export default async function Schedule({
  searchParams,
}: {
  searchParams: Promise<{ patient?: string; reschedule?: string }>;
}) {
  const ctx = await context();
  if (!can(ctx, "readSchedule")) return <NoAccess />;
  const params = await searchParams,
    options = await scheduleOptions(ctx);
  const reschedule =
    can(ctx, "schedule") && params.reschedule
      ? (await appointmentWorkspace(ctx, params.reschedule)).appointment
      : null;
  const patient = reschedule
    ? await schedulingPatient(ctx, reschedule.patientId)
    : can(ctx, "schedule") && params.patient
      ? await schedulingPatient(ctx, params.patient)
      : null;
  return (
    <ScheduleWorkspace
      key={reschedule?.id || "new"}
      {...options}
      timezone={ctx.timezone}
      today={todayKey(ctx.timezone)}
      practiceName={ctx.practiceName}
      initialPatient={patient}
      initialReschedule={
        reschedule
          ? {
              ...reschedule,
              duration: Math.round(
                (+new Date(reschedule.endsAt) - +new Date(reschedule.startsAt)) / 60000,
              ),
            }
          : null
      }
      canBook={can(ctx, "schedule")}
      canEditHours={can(ctx, "settings")}
      canReadChart={can(ctx, "readChart")}
    />
  );
}

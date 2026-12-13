"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { workTaskAction } from "@/app/work-actions";
import type { WorkWorkspace, workTaskDetail } from "@/lib/work/service";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
type Task = Awaited<ReturnType<typeof workTaskDetail>>["task"];
export function WorkTaskEditor({
  patientId,
  staff,
  task,
  clinical,
  today,
  encounters = [],
  encounterId = "",
}: {
  patientId: string;
  staff: WorkWorkspace["staff"];
  task?: Task;
  clinical: boolean;
  today: string;
  encounters?: WorkWorkspace["encounters"];
  encounterId?: string;
}) {
  const router = useRouter(),
    [pending, setPending] = useState(false),
    [dirty, setDirty] = useState(false),
    [error, setError] = useState(""),
    [visibility, setVisibility] = useState(
      task?.visibility || (clinical ? "CLINICAL" : "OPERATIONS"),
    );
  const request = useRef({ fingerprint: "", key: "" });
  useUnsavedPatientChanges(dirty);
  return (
    <form
      className="billing-form"
      onChange={() => setDirty(true)}
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget,
          v = new FormData(form);
        const input = {
          patientId,
          taskId: task?.id,
          encounterId: task?.encounterId || String(v.get("encounterId") || ""),
          visibility,
          version: task?.version || 0,
          reason: String(v.get("reason") || ""),
          task: {
            title: String(v.get("title") || ""),
            note: String(v.get("note") || ""),
            assigneeId: String(v.get("assigneeId") || ""),
            dueOn: String(v.get("dueOn") || ""),
            priority: String(v.get("priority") || "ROUTINE"),
            status: String(v.get("status") || "OPEN"),
          },
        };
        const fingerprint = JSON.stringify(input);
        if (request.current.fingerprint !== fingerprint)
          request.current = { fingerprint, key: crypto.randomUUID() };
        setPending(true);
        setError("");
        try {
          const r = await workTaskAction({ ...input, operationKey: request.current.key });
          if (!r.ok) {
            setError(r.error);
            return;
          }
          setDirty(false);
          router.push(`/work/${r.id}?saved=yes`);
          router.refresh();
        } catch {
          setError("Connection unavailable. Retry unchanged details; your edits are retained.");
        } finally {
          setPending(false);
        }
      }}
    >
      <fieldset disabled={pending} className="work-form-grid">
        <label>
          Task visibility
          <select
            aria-label="Task visibility"
            value={visibility}
            disabled={Boolean(task) || !clinical}
            onChange={(e) => setVisibility(e.target.value)}
          >
            <option value="OPERATIONS">Operational · staff work</option>
            {clinical && <option value="CLINICAL">Clinical · chart-authorized staff</option>}
          </select>
        </label>
        <label>
          Task title
          <input name="title" required minLength={3} maxLength={160} defaultValue={task?.title} />
        </label>
        <label className="work-wide">
          Task notes
          <textarea name="note" rows={3} maxLength={4000} defaultValue={task?.note} />
        </label>
        {visibility === "OPERATIONS" && (
          <p className="muted work-wide">
            Operational tasks are visible to practice staff, including front desk. Keep clinical
            findings and treatment details in clinical tasks.
          </p>
        )}
        <label>
          Assigned to
          <select
            name="assigneeId"
            aria-label="Assigned to"
            key={visibility}
            defaultValue={task?.assigneeId || ""}
          >
            <option value="">Unassigned</option>
            {task?.assigneeId &&
              !staff.some(
                (s) => s.id === task.assigneeId && (visibility !== "CLINICAL" || s.clinical),
              ) && (
                <option value={task.assigneeId} disabled>
                  {task.assigneeName} · inactive; reassign before saving
                </option>
              )}
            {staff
              .filter((s) => visibility !== "CLINICAL" || s.clinical)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
          </select>
        </label>
        <label>
          Due date
          <input name="dueOn" type="date" required defaultValue={task?.dueOn || today} />
        </label>
        <label>
          Priority
          <select name="priority" aria-label="Priority" defaultValue={task?.priority || "ROUTINE"}>
            <option value="ROUTINE">Routine</option>
            <option value="HIGH">High</option>
            <option value="URGENT">Urgent</option>
          </select>
        </label>
        <label>
          Status
          <select
            name="status"
            aria-label="Status"
            defaultValue={task?.status || "OPEN"}
            disabled={!task}
          >
            <option value="OPEN">Open</option>
            {task && (
              <>
                <option value="IN_PROGRESS">In progress</option>
                <option value="COMPLETED">Completed</option>
                <option value="CANCELLED">Cancelled</option>
              </>
            )}
          </select>
        </label>
        {!task && clinical && visibility === "CLINICAL" && (
          <label className="work-wide">
            Linked encounter (optional)
            <select
              name="encounterId"
              aria-label="Linked encounter (optional)"
              defaultValue={encounters.some((e) => e.id === encounterId) ? encounterId : ""}
            >
              <option value="">Patient follow-up without an encounter</option>
              {encounters.map((e) => (
                <option value={e.id} key={e.id}>
                  {e.createdAt.slice(0, 10)} · {e.status.toLowerCase()} · {e.id.slice(-6)}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="work-wide">
          {task ? "Reason for change" : "Task source / reason"}
          <textarea name="reason" required minLength={3} maxLength={1000} rows={2} />
        </label>
        <div className="work-wide">
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button className="button primary">
            {pending ? "Saving…" : task ? "Save task changes" : "Create task"}
          </button>
        </div>
      </fieldset>
    </form>
  );
}

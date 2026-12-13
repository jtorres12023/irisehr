"use client";
import { clinicalVisitLabel } from "@/lib/demo/clinical-date";
import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { FittingWorkspace, FittingEvent, TrialFields } from "@/lib/contact-lenses/contract";
import { saveFittingAction } from "@/app/actions";
import { Field } from "./forms";
import { Badge } from "./ui";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
const words = (s: string) => s.toLowerCase().replaceAll("_", " ");
const labels: Record<string, string> = {
  eye: "Eye",
  brand: "Manufacturer / brand",
  sphere: "Sphere / power",
  cylinder: "Cylinder",
  axis: "Axis",
  add: "Add",
  baseCurve: "Base curve (mm)",
  diameter: "Diameter (mm)",
  design: "Design / material",
  wearSchedule: "Wear schedule",
  replacementSchedule: "Replacement schedule",
  notes: "Trial instructions",
  state: "Trial state",
  dispensedOn: "Handed to patient",
  quantity: "Lenses handed over",
  instructions: "Handoff instructions",
  seenOn: "Follow-up date",
  comfort: "Comfort",
  vision: "Vision / acuity as recorded",
  fit: "Fit observations",
  assessment: "Assessment",
  outcome: "Assessment outcome",
  nextFollowUpOn: "Recommended next follow-up",
  overRefraction: "Over-refraction as recorded",
};
type Editor = {
  encounters: FittingWorkspace["encounters"];
  kind: "OPEN" | "TRIAL" | "DISPENSE" | "FOLLOW_UP" | "STATUS" | "VOID_RECORD";
  trialId?: string;
  eventId?: string;
  version: number;
  encounterId: string;
  encounterVersion: number;
};
export function ContactLensFittings({
  w,
  initialEpisode = "",
  initialEncounter = "",
}: {
  w: FittingWorkspace;
  initialEpisode?: string;
  initialEncounter?: string;
}) {
  const router = useRouter(),
    retry = useRef({ payload: "", key: "" });
  const [selected, setSelected] = useState(initialEpisode || w.episodes[0]?.id || ""),
    [editor, setEditor] = useState<Editor | null>(null),
    [dirty, setDirty] = useState(false),
    [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [nonce, setNonce] = useState(0),
    [reviewed, setReviewed] = useState(false),
    [historyCount, setHistoryCount] = useState(20);
  const [refreshing, startRefresh] = useTransition();
  const busy = pending || refreshing;
  useUnsavedPatientChanges(dirty);
  const episode = w.episodes.find((e) => e.id === selected),
    trial = episode?.trials.find((t) => t.id === editor?.trialId);
  function open(kind: Editor["kind"], trialId?: string, eventId?: string) {
    if (busy || (dirty && !confirm("Discard unsaved fitting edits?"))) return;
    const encounter = w.encounters.find((e) => e.id === initialEncounter) || w.encounters[0];
    setEditor({
      encounters: w.encounters,
      kind,
      trialId,
      eventId,
      version: episode?.version ?? 0,
      encounterId: encounter?.id ?? "",
      encounterVersion: encounter?.version ?? 0,
    });
    setDirty(false);
    setError("");
    setNonce((n) => n + 1);
    setReviewed(false);
  }
  function trialReference(event: FittingEvent) {
    const source = episode?.events.find(
      (e) =>
        e.kind === "TRIAL" &&
        e.payload.trialId === event.payload.trialId &&
        e.payload.trialVersion === event.payload.trialVersion,
    );
    const fields = source?.payload.fields as TrialFields | undefined;
    return fields
      ? `${fields.eye} · ${fields.brand} ${fields.sphere} · trial version ${event.payload.trialVersion}`
      : "Trial reference unavailable";
  }
  return (
    <div className="stack">
      <p className="notice">
        <strong>TRIAL FITTING RECORD — NOT A FINAL PRESCRIPTION.</strong> Trial handoffs are
        distinct from final prescription release. Original signed exams remain unchanged.
      </p>
      <div className="button-group no-print">
        <Field label="Fitting episode">
          <select
            value={selected}
            onChange={(e) => {
              if (dirty && !confirm("Discard unsaved fitting edits?")) return;
              setSelected(e.target.value);
              setEditor(null);
              setDirty(false);
              setError("");
              setHistoryCount(20);
            }}
            disabled={busy}
          >
            {!w.episodes.length && <option value="">No episodes yet</option>}
            {w.episodes.map((e) => (
              <option key={e.id} value={e.id}>
                {e.title} · {words(e.state)}
              </option>
            ))}
          </select>
        </Field>
        {w.canManage && (
          <button
            type="button"
            disabled={busy}
            className="button primary"
            onClick={() => open("OPEN")}
          >
            Start fitting episode
          </button>
        )}
      </div>
      {episode && (
        <>
          <section className="card padded stack">
            <div className="section-heading">
              <div>
                <h2>{episode.title}</h2>
                <p>
                  Trial fitting · version {episode.version} · <Badge status={episode.state} />
                </p>
              </div>
              <div className="button-group no-print">
                {w.canManage && episode.state === "OPEN" && (
                  <button
                    type="button"
                    disabled={busy}
                    className="button secondary"
                    onClick={() => open("TRIAL")}
                  >
                    Add eye-specific trial
                  </button>
                )}
                {w.canManage && episode.state !== "ENTERED_IN_ERROR" && (
                  <button
                    type="button"
                    disabled={busy}
                    className="button secondary"
                    onClick={() => open("STATUS")}
                  >
                    Change fitting status
                  </button>
                )}
              </div>
            </div>
            {episode.finalization ? (
              <p className="notice">
                Final prescription issued by {episode.finalization.actorName} from fitting version{" "}
                {episode.finalization.episodeVersion}.{" "}
                <Link href={`/prescriptions/${episode.finalization.prescriptionId}`}>
                  Open {episode.finalization.prescriptionState.toLowerCase()} prescription and
                  correction history
                </Link>
                {episode.version !== episode.finalization.episodeVersion && (
                  <> · Fitting changed after issuance; the issued prescription remains unchanged.</>
                )}
              </p>
            ) : (
              w.canManage &&
              ["OPEN", "CLOSED"].includes(episode.state) && (
                <Link
                  className="button primary no-print"
                  href={`/patients/${w.patientId}/contact-lenses/finalize?episode=${episode.id}`}
                >
                  Review final prescription
                </Link>
              )
            )}
            {episode.state !== "OPEN" && (
              <p className="notice">
                {words(episode.state)} fitting. Closing a fitting does not approve or issue a final
                prescription.
              </p>
            )}
            {!episode.trials.length && (
              <p>
                No structured trials yet. Existing free-text trial notes remain in their original
                exams.
              </p>
            )}
            <div className="form-grid">
              {episode.trials.map((t) => (
                <section
                  className="subcard stack"
                  key={t.id}
                  aria-label={`${t.fields.eye} ${t.fields.brand} trial`}
                >
                  <div>
                    <h3>
                      {t.fields.eye} · {t.fields.brand}
                    </h3>
                    <Badge status="TRIAL" /> · {words(t.fields.state)} · version {t.version}
                  </div>
                  <dl className="details-grid">
                    {[
                      "sphere",
                      "cylinder",
                      "axis",
                      "add",
                      "baseCurve",
                      "diameter",
                      "design",
                      "wearSchedule",
                      "replacementSchedule",
                      "notes",
                    ]
                      .filter(
                        (key) =>
                          ["sphere", "cylinder", "axis", "add", "baseCurve", "diameter"].includes(
                            key,
                          ) || !!t.fields[key as keyof TrialFields],
                      )
                      .map((key) => (
                        <div key={key}>
                          <dt>{labels[key]}</dt>
                          <dd>{t.fields[key as keyof TrialFields] || "Not recorded"}</dd>
                        </div>
                      ))}
                  </dl>
                  {episode.state === "OPEN" && (
                    <div className="button-group no-print">
                      {w.canManage && (
                        <button
                          type="button"
                          disabled={busy}
                          className="button secondary"
                          onClick={() => open("TRIAL", t.id)}
                        >
                          Revise {t.fields.eye} trial
                        </button>
                      )}
                      {w.canDispense && t.fields.state === "ACTIVE" && (
                        <button
                          type="button"
                          disabled={busy}
                          className="button secondary"
                          onClick={() => open("DISPENSE", t.id)}
                        >
                          Record {t.fields.eye} trial handoff
                        </button>
                      )}
                      {w.canManage && t.fields.state === "ACTIVE" && (
                        <button
                          type="button"
                          disabled={busy}
                          className="button secondary"
                          onClick={() => open("FOLLOW_UP", t.id)}
                        >
                          Record {t.fields.eye} follow-up
                        </button>
                      )}
                    </div>
                  )}
                </section>
              ))}
            </div>
          </section>
        </>
      )}
      {editor && (
        <section className="card padded no-print" aria-label="Fitting editor">
          <h2>
            {editor.kind === "OPEN"
              ? "New fitting episode"
              : editor.kind === "TRIAL"
                ? trial
                  ? "Revise trial — preserves earlier versions"
                  : "Add eye-specific trial"
                : editor.kind === "DISPENSE"
                  ? "Record trial handoff"
                  : editor.kind === "FOLLOW_UP"
                    ? "Record fitting follow-up"
                    : editor.kind === "STATUS"
                      ? "Change fitting status"
                      : "Mark record entered in error"}
          </h2>
          <form
            key={nonce}
            className="stack"
            onChange={(e) => {
              setDirty(true);
              if (!(e.target instanceof HTMLInputElement && e.target.name === "reviewed"))
                setReviewed(false);
            }}
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy) return;
              const fd = new FormData(e.currentTarget),
                get = (key: string) => String(fd.get(key) ?? ""),
                source = editor.encounters.find((e) => e.id === get("encounterId"));
              const encounterVersion =
                source?.id === editor.encounterId
                  ? editor.encounterVersion
                  : (source?.version ?? 0);
              const base = {
                patientId: w.patientId,
                episodeId: editor.kind === "OPEN" ? "" : selected,
                version: editor.kind === "OPEN" ? 0 : editor.version,
                kind: editor.kind,
                encounterId: get("encounterId"),
                encounterVersion,
                reason: get("reason"),
                reviewed: get("reviewed") === "on",
              };
              let extra: Record<string, unknown> = {};
              if (editor.kind === "OPEN") extra = { title: get("title") };
              if (editor.kind === "TRIAL")
                extra = {
                  trialId: trial?.id ?? "",
                  trialVersion: trial?.version ?? 0,
                  fields: Object.fromEntries(
                    [
                      "eye",
                      "brand",
                      "sphere",
                      "cylinder",
                      "axis",
                      "add",
                      "baseCurve",
                      "diameter",
                      "design",
                      "wearSchedule",
                      "replacementSchedule",
                      "notes",
                      "state",
                    ].map((k) => [k, get(k)]),
                  ),
                };
              if (editor.kind === "DISPENSE")
                extra = {
                  trialId: trial?.id,
                  trialVersion: trial?.version,
                  dispensedOn: get("dispensedOn"),
                  quantity: Number(get("quantity")),
                  instructions: get("instructions"),
                };
              if (editor.kind === "FOLLOW_UP")
                extra = {
                  trialId: trial?.id,
                  trialVersion: trial?.version,
                  ...Object.fromEntries(
                    [
                      "seenOn",
                      "comfort",
                      "vision",
                      "fit",
                      "assessment",
                      "overRefraction",
                      "outcome",
                      "nextFollowUpOn",
                    ].map((k) => [k, get(k)]),
                  ),
                };
              if (editor.kind === "STATUS") extra = { state: get("state") };
              if (editor.kind === "VOID_RECORD") extra = { eventId: editor.eventId };
              const payload = { ...base, ...extra },
                serialized = JSON.stringify(payload);
              if (retry.current.payload !== serialized)
                retry.current = { payload: serialized, key: crypto.randomUUID() };
              setPending(true);
              setError("");
              try {
                const result = await saveFittingAction({
                  ...payload,
                  operationKey: retry.current.key,
                });
                if (result.error) setError(result.error);
                else {
                  setDirty(false);
                  setEditor(null);
                  setSelected(result.episodeId!);
                  startRefresh(() => router.refresh());
                }
              } catch {
                setError("Unable to confirm the save. Retry unchanged to safely check its result.");
              } finally {
                setPending(false);
              }
            }}
          >
            <fieldset disabled={busy} className="stack">
              <Field
                label="Linked visit"
                hint="Most recent 100 visits plus any visit opened from the exam. This fitting entry is a separate attributed record, including when linked to a signed exam."
              >
                <select name="encounterId" defaultValue={editor.encounterId} required>
                  <option value="">Choose a visit</option>
                  {editor.encounters.map((e) => (
                    <option key={e.id} value={e.id}>
                      {clinicalVisitLabel(e)} · {words(e.status)} · version {e.version} ·{" "}
                      {e.id.slice(-6)}
                    </option>
                  ))}
                </select>
              </Field>
              {editor.kind === "OPEN" && (
                <Field label="Fitting title">
                  <input
                    name="title"
                    required
                    minLength={3}
                    maxLength={160}
                    placeholder="e.g. Daily lens fitting"
                  />
                </Field>
              )}
              {editor.kind === "TRIAL" && (
                <>
                  <div className="form-grid">
                    <Field label="Trial eye">
                      <select
                        name="eye"
                        defaultValue={trial?.fields.eye ?? "OD"}
                        disabled={!!trial}
                      >
                        <option>OD</option>
                        <option>OS</option>
                      </select>
                    </Field>
                    {trial && <input type="hidden" name="eye" value={trial.fields.eye} />}
                    {[
                      "brand",
                      "sphere",
                      "cylinder",
                      "axis",
                      "add",
                      "baseCurve",
                      "diameter",
                      "design",
                      "wearSchedule",
                      "replacementSchedule",
                    ].map((key) => (
                      <Field label={labels[key]} key={key}>
                        <input
                          name={key}
                          defaultValue={trial?.fields[key as keyof TrialFields] ?? ""}
                          required={["brand", "sphere", "baseCurve", "diameter"].includes(key)}
                          maxLength={
                            key === "brand" || key === "design"
                              ? 200
                              : key.endsWith("Schedule")
                                ? 300
                                : 20
                          }
                        />
                      </Field>
                    ))}
                    <Field label="Trial state">
                      <select name="state" defaultValue={trial?.fields.state ?? "ACTIVE"}>
                        <option value="ACTIVE">Active trial</option>
                        <option value="DISCONTINUED">Discontinued trial</option>
                      </select>
                    </Field>
                  </div>
                  <Field label="Trial instructions">
                    <textarea
                      name="notes"
                      defaultValue={trial?.fields.notes ?? ""}
                      maxLength={2000}
                    />
                  </Field>
                </>
              )}
              {["DISPENSE", "FOLLOW_UP"].includes(editor.kind) && (
                <p className="notice">
                  {trial?.fields.eye} · {trial?.fields.brand} · {trial?.fields.sphere} · trial
                  version {trial?.version}
                </p>
              )}
              {editor.kind === "DISPENSE" && (
                <>
                  <p>
                    This records trial lenses handed to the patient. It does not reduce inventory or
                    record final prescription release.
                  </p>
                  <div className="form-grid">
                    <Field label="Handoff date">
                      <input
                        name="dispensedOn"
                        type="date"
                        required
                        max={w.today}
                        defaultValue={w.today}
                      />
                    </Field>
                    <Field label="Number of lenses">
                      <input
                        name="quantity"
                        type="number"
                        min={1}
                        max={365}
                        required
                        defaultValue={1}
                      />
                    </Field>
                  </div>
                  <Field label="Handoff instructions">
                    <textarea name="instructions" required minLength={3} maxLength={2000} />
                  </Field>
                </>
              )}
              {editor.kind === "FOLLOW_UP" && (
                <>
                  <div className="form-grid">
                    <Field label="Follow-up date">
                      <input
                        name="seenOn"
                        type="date"
                        required
                        max={w.today}
                        defaultValue={w.today}
                      />
                    </Field>
                    <Field label="Comfort">
                      <select name="comfort" defaultValue="NOT_ASSESSED">
                        {["NOT_ASSESSED", "GOOD", "FAIR", "POOR"].map((v) => (
                          <option value={v} key={v}>
                            {words(v)}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Vision / acuity as recorded">
                      <input name="vision" maxLength={200} />
                    </Field>
                    <Field label="Assessment outcome">
                      <select name="outcome" defaultValue="REVIEW_NEEDED">
                        {["REVIEW_NEEDED", "CONTINUE", "CHANGE_TRIAL", "DISCONTINUE"].map((v) => (
                          <option value={v} key={v}>
                            {words(v)}
                          </option>
                        ))}
                      </select>
                    </Field>
                  </div>
                  <Field label="Fit observations">
                    <textarea name="fit" maxLength={1000} />
                  </Field>
                  <Field label="Over-refraction as recorded">
                    <textarea name="overRefraction" maxLength={1000} />
                  </Field>
                  <Field label="Follow-up assessment">
                    <textarea name="assessment" required minLength={3} maxLength={3000} />
                  </Field>
                  <Field
                    label="Recommended next follow-up"
                    hint="Recommendation only; no appointment or task is created."
                  >
                    <input name="nextFollowUpOn" type="date" />
                  </Field>
                  <p>
                    Recording an assessment does not revise or discontinue a trial. Use Revise trial
                    to make an explicit change.
                  </p>
                </>
              )}
              {editor.kind === "STATUS" && (
                <Field label="Fitting status">
                  <select name="state" required defaultValue="">
                    <option value="">Choose a new state</option>
                    {["OPEN", "PAUSED", "CLOSED", "ENTERED_IN_ERROR"]
                      .filter((s) => s !== episode?.state)
                      .map((s) => (
                        <option value={s} key={s}>
                          {words(s)}
                        </option>
                      ))}
                  </select>
                </Field>
              )}
              {editor.kind === "VOID_RECORD" && (
                <p>
                  The original handoff or follow-up stays in history with its entered-in-error
                  annotation. This does not return stock or change the trial.
                </p>
              )}
              <Field label="Clinical record reason">
                <textarea name="reason" minLength={3} maxLength={1000} required />
              </Field>
              <label className="check">
                <input
                  name="reviewed"
                  type="checkbox"
                  checked={reviewed}
                  onChange={(e) => setReviewed(e.target.checked)}
                  required
                />{" "}
                I reviewed the linked visit, eye, trial version and recorded details.
              </label>
              {error && (
                <p className="notice" role="alert">
                  {error}
                </p>
              )}
              <div className="button-group">
                <button type="submit" className="button primary">
                  {pending ? "Saving…" : "Save fitting record"}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  className="button secondary"
                  onClick={() => {
                    if (!dirty || confirm("Discard unsaved fitting edits?")) {
                      setEditor(null);
                      setDirty(false);
                    }
                  }}
                >
                  Cancel
                </button>
              </div>
            </fieldset>
          </form>
        </section>
      )}
      {episode && (
        <section className="card padded stack">
          <h2>Fitting history</h2>
          <p>
            Every change is retained. All entries below concern trial fitting, not a finalized
            prescription.
          </p>
          {episode.events
            .slice(-historyCount)
            .reverse()
            .map((event) => (
              <section className="subcard stack" key={event.id} id={`fitting-event-${event.id}`}>
                <div>
                  <strong>
                    {event.kind === "TRIAL"
                      ? "Trial recorded / revised"
                      : event.kind === "DISPENSE"
                        ? "Trial lenses handed over"
                        : event.kind === "FOLLOW_UP"
                          ? "Fitting follow-up"
                          : event.kind === "STATUS"
                            ? "Fitting status changed"
                            : event.kind === "VOID_RECORD"
                              ? "Record marked entered in error"
                              : "Fitting opened"}
                  </strong>
                  {episode.voided.includes(event.id) && (
                    <>
                      {" "}
                      · <Badge status="ENTERED_IN_ERROR" />
                    </>
                  )}
                </div>
                <p>
                  {event.actorName} · {event.createdAt} ·{" "}
                  <Link href={`/encounters/${event.encounterId}`}>
                    Linked {words(event.encounterSnapshot.status)} visit
                  </Link>{" "}
                  (version {event.encounterSnapshot.version})
                </p>
                {event.kind === "VOID_RECORD" && (
                  <p>
                    <a href={`#fitting-event-${String(event.payload.eventId)}`}>
                      View the record marked entered in error
                    </a>
                  </p>
                )}
                {["TRIAL", "DISPENSE", "FOLLOW_UP"].includes(event.kind) && (
                  <p>{trialReference(event)}</p>
                )}
                <details>
                  <summary>Recorded details</summary>
                  <dl className="details-grid">
                    {Object.entries(
                      event.kind === "TRIAL"
                        ? (event.payload.fields as Record<string, string>)
                        : event.payload,
                    )
                      .filter(([k]) => !["trialId", "trialVersion", "eventId"].includes(k))
                      .map(([k, v]) => (
                        <div key={k}>
                          <dt>{labels[k] ?? words(k)}</dt>
                          <dd className="preserve">{String(v || "Not recorded")}</dd>
                        </div>
                      ))}
                  </dl>
                </details>
                <p className="preserve">Reason: {event.reason}</p>
                {event.kind === "FOLLOW_UP" &&
                  !!event.payload.nextFollowUpOn &&
                  !episode.voided.includes(event.id) && (
                    <p>
                      Recommended next follow-up: {String(event.payload.nextFollowUpOn)} (not
                      booked).{" "}
                      <Link
                        className="no-print"
                        href={`/work?scope=TEAM&patient=${w.patientId}&encounter=${event.encounterId}#new-task`}
                      >
                        Manage follow-up tasks
                      </Link>{" "}
                      ·{" "}
                      <Link className="no-print" href={`/schedule?patient=${w.patientId}`}>
                        Open schedule
                      </Link>
                    </p>
                  )}
                {w.canManage &&
                  episode.state !== "ENTERED_IN_ERROR" &&
                  ["DISPENSE", "FOLLOW_UP"].includes(event.kind) &&
                  !episode.voided.includes(event.id) && (
                    <button
                      type="button"
                      disabled={busy}
                      className="button secondary no-print"
                      onClick={() => open("VOID_RECORD", undefined, event.id)}
                    >
                      Mark record entered in error
                    </button>
                  )}
              </section>
            ))}
          {episode.events.length > historyCount && (
            <button
              type="button"
              disabled={busy}
              className="button secondary"
              onClick={() => setHistoryCount((n) => n + 20)}
            >
              Show earlier fitting records
            </button>
          )}
        </section>
      )}
    </div>
  );
}

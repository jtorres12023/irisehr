"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { FittingWorkspace } from "@/lib/contact-lenses/contract";
import { finalizeFittingAction } from "@/app/actions";
import { Field } from "./forms";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
const keys = ["sphere", "cylinder", "axis", "add", "brand", "baseCurve", "diameter"] as const;
export function FittingFinalizationForm({
  patientId,
  episode,
}: {
  patientId: string;
  episode: FittingWorkspace["episodes"][number];
}) {
  const router = useRouter(),
    retry = useRef({ payload: "", key: "" });
  const [source] = useState(episode),
    [selected, setSelected] = useState({ OD: "", OS: "" }),
    [followups, setFollowups] = useState({ OD: "", OS: "" }),
    [values, setValues] = useState({
      OD: Object.fromEntries(keys.map((k) => [k, ""])),
      OS: Object.fromEntries(keys.map((k) => [k, ""])),
    }),
    [dirty, setDirty] = useState(false),
    [pending, setPending] = useState(false),
    [reviewed, setReviewed] = useState(false),
    [error, setError] = useState("");
  useUnsavedPatientChanges(dirty);
  const expiry = new Date();
  expiry.setUTCFullYear(expiry.getUTCFullYear() + 1);
  expiry.setUTCDate(expiry.getUTCDate() + 2);
  return (
    <form
      className="card padded stack"
      onChange={(e) => {
        setDirty(true);
        if (!(e.target instanceof HTMLInputElement && e.target.name === "reviewed"))
          setReviewed(false);
      }}
      onSubmit={async (e) => {
        e.preventDefault();
        if (pending) return;
        const fd = new FormData(e.currentTarget),
          get = (key: string) => String(fd.get(key) ?? ""),
          eyes = Object.fromEntries(
            (["OD", "OS"] as const).map((eye) => {
              const t = source.trials.find((t) => t.id === selected[eye]);
              return [
                eye,
                {
                  trialId: t?.id ?? "",
                  trialVersion: t?.version ?? 0,
                  followUpId: followups[eye],
                  noFollowUpReason: get(`${eye}.noFollowUpReason`),
                },
              ];
            }),
          );
        const payload = {
          patientId,
          episodeId: source.id,
          episodeVersion: source.version,
          basisFingerprint: source.basisFingerprint,
          eyes,
          reason: get("reason"),
          adjustmentReason: get("adjustmentReason"),
          reviewed: get("reviewed") === "on",
          final: {
            expiresAt: get("expiresAt"),
            medicalReason: get("medicalReason"),
            parameters: { ...values, notes: get("notes") },
          },
        };
        const serialized = JSON.stringify(payload);
        if (retry.current.payload !== serialized)
          retry.current = { payload: serialized, key: crypto.randomUUID() };
        setPending(true);
        setError("");
        try {
          const result = await finalizeFittingAction({
            ...payload,
            operationKey: retry.current.key,
          });
          if (result.error) setError(result.error);
          else {
            setDirty(false);
            router.push(`/prescriptions/${result.prescriptionId}`);
          }
        } catch {
          setError("Unable to confirm issuance. Retry unchanged to safely check its result.");
        } finally {
          setPending(false);
        }
      }}
    >
      <p className="notice">
        Review fitting version {source.version}. Issuance creates a permanent final prescription and
        a separate paper-release requirement. Closing a fitting, handing out trial lenses or
        printing does not record final prescription release.
      </p>
      <fieldset disabled={pending} className="stack">
        <div className="form-grid">
          {(["OD", "OS"] as const).map((eye) => {
            const trial = source.trials.find((t) => t.id === selected[eye]),
              follow = source.events.find((e) => e.id === followups[eye]);
            return (
              <section className="subcard padded stack" key={eye}>
                <h2>{eye} · Final lens review</h2>
                <Field label={`${eye} source trial`}>
                  <select
                    required
                    value={selected[eye]}
                    onChange={(e) => {
                      if (
                        selected[eye] &&
                        !confirm(`Replace ${eye} draft final values with the selected trial?`)
                      )
                        return;
                      const trial = source.trials.find((t) => t.id === e.target.value);
                      setSelected((s) => ({ ...s, [eye]: e.target.value }));
                      setFollowups((s) => ({ ...s, [eye]: "" }));
                      setValues((s) => ({
                        ...s,
                        [eye]: Object.fromEntries(keys.map((k) => [k, trial?.fields[k] ?? ""])),
                      }));
                    }}
                  >
                    <option value="">Choose an active trial</option>
                    {source.trials
                      .filter((t) => t.fields.eye === eye && t.fields.state === "ACTIVE")
                      .map((t) => (
                        <option value={t.id} key={t.id}>
                          {t.fields.brand} · {t.fields.sphere} · version {t.version}
                        </option>
                      ))}
                  </select>
                </Field>
                {trial && (
                  <>
                    <p>
                      Copied from {trial.fields.eye} trial version {trial.version}. Confirm each
                      final field; adjustments require an explanation below.
                    </p>
                    <div className="form-grid">
                      {keys.map((k) => (
                        <Field
                          label={`${eye} final ${k === "baseCurve" ? "base curve (mm)" : k === "diameter" ? "diameter (mm)" : k}`}
                          key={k}
                        >
                          <input
                            required={["sphere", "brand", "baseCurve", "diameter"].includes(k)}
                            value={values[eye][k]}
                            onChange={(e) =>
                              setValues((s) => ({
                                ...s,
                                [eye]: { ...s[eye], [k]: e.target.value },
                              }))
                            }
                            maxLength={k === "brand" ? 200 : 20}
                          />
                        </Field>
                      ))}
                    </div>
                    <Field label={`${eye} reviewed follow-up`}>
                      <select
                        value={followups[eye]}
                        onChange={(e) => setFollowups((s) => ({ ...s, [eye]: e.target.value }))}
                      >
                        <option value="">No follow-up used — document why</option>
                        {source.events
                          .filter(
                            (e) =>
                              e.kind === "FOLLOW_UP" &&
                              e.payload.trialId === trial.id &&
                              e.payload.trialVersion === trial.version &&
                              !source.voided.includes(e.id),
                          )
                          .map((e) => (
                            <option value={e.id} key={e.id}>
                              {String(e.payload.seenOn)} ·{" "}
                              {String(e.payload.outcome).toLowerCase().replaceAll("_", " ")} ·{" "}
                              {e.actorName}
                            </option>
                          ))}
                      </select>
                    </Field>
                    {follow ? (
                      <div className="notice">
                        <p>
                          Comfort:{" "}
                          {String(follow.payload.comfort).toLowerCase().replaceAll("_", " ")} ·
                          Vision: {String(follow.payload.vision) || "Not recorded"}
                        </p>
                        <p>Fit: {String(follow.payload.fit) || "Not recorded"}</p>
                        <p>
                          Over-refraction:{" "}
                          {String(follow.payload.overRefraction ?? "") || "Not recorded"}
                        </p>
                        <p className="preserve">Assessment: {String(follow.payload.assessment)}</p>
                        <p>
                          Outcome:{" "}
                          {String(follow.payload.outcome).toLowerCase().replaceAll("_", " ")}
                        </p>
                      </div>
                    ) : (
                      <Field label={`${eye} reason no follow-up is used`}>
                        <textarea
                          name={`${eye}.noFollowUpReason`}
                          required
                          minLength={3}
                          maxLength={1000}
                        />
                      </Field>
                    )}
                  </>
                )}
              </section>
            );
          })}
        </div>
        <div className="form-grid">
          <Field label="Final expiration date">
            <input
              type="date"
              name="expiresAt"
              required
              defaultValue={expiry.toISOString().slice(0, 10)}
            />
          </Field>
          <Field label="Reason for shortened validity">
            <textarea name="medicalReason" maxLength={3000} />
          </Field>
        </div>
        <Field label="Final patient instructions">
          <textarea name="notes" maxLength={3000} />
        </Field>
        <Field
          label="Reason for adjusting final lens values"
          hint="Required when any final lens value differs from its selected trial."
        >
          <textarea name="adjustmentReason" maxLength={1000} />
        </Field>
        <Field label="Finalization reason">
          <textarea name="reason" required minLength={3} maxLength={1000} />
        </Field>
        <label className="check">
          <input
            type="checkbox"
            name="reviewed"
            checked={reviewed}
            onChange={(e) => setReviewed(e.target.checked)}
            required
          />{" "}
          I reviewed both selected trial versions, follow-up evidence or its absence, and all final
          prescription values.
        </label>
        {error && (
          <p role="alert" className="notice">
            {error}
          </p>
        )}
        <button className="button primary" type="submit">
          {pending ? "Issuing…" : "Issue reviewed final prescription"}
        </button>
      </fieldset>
    </form>
  );
}

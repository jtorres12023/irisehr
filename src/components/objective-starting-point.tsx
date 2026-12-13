"use client";
import { useState, useRef, useEffect } from "react";
import type { Findings } from "@/lib/clinical";
import type { RefractionView } from "@/lib/instruments/contract";
import {
  refractionFindingLabel,
  startingPointValues,
  selectedStartingPoint,
  canUndoStartingPoint,
  type StartingPointEvent,
  type StartingPointHistory,
} from "@/lib/refraction-workflow";

export function StartingPointHistoryList({ history }: { history: StartingPointHistory[] }) {
  if (!history.length) return null;
  return (
    <details className="starting-point-history">
      <summary>Starting point history ({history.length})</summary>
      {history.map((item) => (
        <div className="subcard" key={item.operationId}>
          <strong>
            {item.kind === "UNDO" ? "Undid copy" : "Copied starting point"} · {item.sourceName}
          </strong>
          <p className="muted-text">
            {item.actorName} · {new Date(item.at).toLocaleString()}
          </p>
          <dl>
            {Object.entries(item.after).map(([key, value]) => (
              <div key={key}>
                <dt>{refractionFindingLabel(key)}</dt>
                <dd>
                  {item.before[key] || "Blank"} → {value || "Blank"}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </details>
  );
}
export function ObjectiveStartingPoint({
  records,
  findings,
  history,
  onApply,
}: {
  records: RefractionView[];
  findings: Findings;
  history: StartingPointHistory[];
  onApply: (values: Findings, event: StartingPointEvent, sourceName: string) => void;
}) {
  const objective = records.filter((r) => r.measurements.stage === "OBJECTIVE");
  const [selected, setSelected] = useState(objective.at(-1)?.id || "");
  const source = objective.find((r) => r.id === selected);
  const [preview, setPreview] = useState(false),
    [keys, setKeys] = useState<string[]>([]),
    [confirmed, setConfirmed] = useState(false),
    [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null),
    opener = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (preview) dialog.current?.showModal();
  }, [preview]);
  function close() {
    dialog.current?.close();
    setPreview(false);
    opener.current?.focus({ preventScroll: true });
  }
  const values = source ? startingPointValues(source.measurements) : {};
  const actualKeys = keys.some((k) => /^(sphere|cylinder|axis)/.test(k))
    ? [...keys, "cylinderConvention"]
    : keys;
  const undone = new Set(history.filter((h) => h.kind === "UNDO").map((h) => h.undoOf));
  const last = history.filter((h) => h.kind === "APPLY" && !undone.has(h.operationId)).at(-1);
  function apply() {
    if (!source || !confirmed) return;
    try {
      const after = selectedStartingPoint(source.measurements, actualKeys);
      const proposed = { ...findings, ...after };
      for (const eye of ["OD", "OS"]) {
        const c = Number(proposed[`cylinder${eye}`]?.replace("−", "-"));
        if (
          (proposed.cylinderConvention === "PLUS" && c < 0) ||
          (proposed.cylinderConvention === "MINUS" && c > 0)
        )
          throw new Error(
            `${eye}: the cylinder sign conflicts with this source. Review both eyes and the convention before copying.`,
          );
      }
      onApply(
        after,
        {
          id: crypto.randomUUID(),
          kind: "APPLY",
          refractionId: source.id,
          keys: actualKeys,
          before: Object.fromEntries(actualKeys.map((k) => [k, findings[k] ?? ""])),
        },
        source.source.name,
      );
      close();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <section className="objective-panel" aria-label="Objective measurements">
      <div className="section-heading">
        <div>
          <h3>Objective reference</h3>
          <p className="muted-text">
            Reviewed device values remain separate from the manifest below.
          </p>
        </div>
        {source && (
          <button
            type="button"
            className="button secondary"
            ref={opener}
            onClick={() => {
              setKeys([]);
              setConfirmed(false);
              setError("");
              setPreview(true);
            }}
          >
            Use as starting point
          </button>
        )}
      </div>
      {!source ? (
        <p className="muted-text">
          No reviewed objective readings for this exam. Review an import in Refractions to make it
          available here.
        </p>
      ) : (
        <>
          {objective.length > 1 && (
            <label>
              Reference measurement{" "}
              <select
                aria-label="Reference measurement"
                value={selected}
                onChange={(e) => setSelected(e.target.value)}
              >
                {objective.map((r) => (
                  <option value={r.id} key={r.id}>
                    {r.source.name} · {r.measuredAt || "Time unknown"}
                  </option>
                ))}
              </select>
            </label>
          )}
          <p className="muted-text">
            {source.source.name} · {source.measurements.cylinderConvention.toLowerCase()} cylinder ·
            Measured{" "}
            {source.measuredAt ? new Date(source.measuredAt).toLocaleString() : "time unknown"}
            <br />
            Reviewed by {source.reviewerName} · {new Date(source.recordedAt).toLocaleString()}
          </p>
          <div className="table-scroll">
            <table className="rx-table">
              <thead>
                <tr>
                  <th>Eye</th>
                  <th>Sphere D</th>
                  <th>Cylinder D</th>
                  <th>Axis °</th>
                  <th>K flat D @ °</th>
                  <th>K steep D @ °</th>
                </tr>
              </thead>
              <tbody>
                {(["OD", "OS"] as const).map((eye) => {
                  const e = source.measurements.eyes[eye];
                  return (
                    <tr key={eye}>
                      <th>{eye}</th>
                      <td>{e?.sphere ?? "—"}</td>
                      <td>{e?.cylinder ?? "—"}</td>
                      <td>{e?.axis ?? "—"}</td>
                      <td>
                        {e?.keratometry
                          ? `${e.keratometry.flat.powerD} @ ${e.keratometry.flat.axisDeg ?? "?"}`
                          : "—"}
                      </td>
                      <td>
                        {e?.keratometry
                          ? `${e.keratometry.steep.powerD} @ ${e.keratometry.steep.axisDeg ?? "?"}`
                          : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
      {last && (
        <div className="starting-point-status">
          <p>
            Starting point: {last.sourceName} ·{" "}
            {canUndoStartingPoint(findings, last)
              ? "Copied values unchanged"
              : "Manifest edited since copy"}
            . Final values require clinical review.
          </p>
          <button
            type="button"
            className="button secondary"
            disabled={!canUndoStartingPoint(findings, last)}
            onClick={() => {
              if (!canUndoStartingPoint(findings, last)) return;
              onApply(
                last.before,
                {
                  id: crypto.randomUUID(),
                  kind: "UNDO",
                  refractionId: last.refractionId,
                  keys: Object.keys(last.after),
                  before: last.after,
                  undoOf: last.operationId,
                },
                last.sourceName,
              );
            }}
          >
            Undo starting point
          </button>
          {!canUndoStartingPoint(findings, last) && (
            <small>
              Undo is unavailable because a copied field changed. Edit those fields directly to
              preserve your work.
            </small>
          )}
        </div>
      )}
      <StartingPointHistoryList history={history} />
      <dialog
        ref={dialog}
        className="modal review-dialog"
        aria-label="Review objective starting point"
        onCancel={(e) => {
          e.preventDefault();
          close();
        }}
      >
        <h2>Review objective starting point</h2>
        <p>
          Select each field to copy. Existing values will be replaced only for selected fields.
          Missing device values, near add, and visual acuity stay as entered.
        </p>
        <p>
          <strong>
            {source?.source.name} · {source?.measurements.cylinderConvention} cylinder
          </strong>
          . No automatic transposition. K axes remain in the original reviewed record; this exam
          stores K powers.
        </p>
        <div className="table-scroll">
          <table className="rx-table">
            <thead>
              <tr>
                <th>Copy</th>
                <th>Current exam</th>
                <th>Device value</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(values)
                .filter(([k]) => k !== "cylinderConvention")
                .map(([key, value]) => (
                  <tr key={key}>
                    <td>
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={keys.includes(key)}
                          onChange={(e) => {
                            setKeys((old) =>
                              e.target.checked ? [...old, key] : old.filter((k) => k !== key),
                            );
                            setConfirmed(false);
                          }}
                        />
                        {refractionFindingLabel(key)}
                      </label>
                    </td>
                    <td>{findings[key] || "Blank"}</td>
                    <td>{value}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        {actualKeys.includes("cylinderConvention") && (
          <p>
            Cylinder convention: {findings.cylinderConvention || "Not recorded"} →{" "}
            {values.cylinderConvention}
          </p>
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
          I reviewed these selections, replacements, and the cylinder convention.
        </label>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="button-group">
          <button type="button" className="button secondary" onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            className="button"
            disabled={!confirmed || !keys.length}
            onClick={apply}
          >
            Copy selected values
          </button>
        </div>
      </dialog>
    </section>
  );
}

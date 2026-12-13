"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { opticalQuoteOptions } from "@/lib/optical/service";
import type { OpticalData, OpticalLine } from "@/lib/optical/contract";
import { money } from "@/lib/billing/contract";
import { opticalAction } from "@/app/optical-actions";
import { Field } from "./forms";
import { SchedulingPatientPicker } from "./scheduling-patient-picker";
import { useUnsavedPatientChanges } from "./use-unsaved-patient-changes";
type W = Awaited<ReturnType<typeof opticalQuoteOptions>>;
export function OpticalPatientPicker() {
  const router = useRouter();
  return (
    <section className="card padded">
      <h2>Choose a patient</h2>
      <SchedulingPatientPicker
        patient={null}
        onSelect={(p) => {
          if (p) router.push(`/optical/new?patient=${p.id}`);
        }}
      />
    </section>
  );
}
const selectionLabels: Record<string, string> = {
  frame: "Frame / patient-owned frame details",
  lensDesign: "Lens design",
  material: "Lens material",
  coating: "Coating",
  tint: "Tint",
  pdOD: "OD monocular PD (mm)",
  pdOS: "OS monocular PD (mm)",
  heightOD: "OD fitting height (mm)",
  heightOS: "OS fitting height (mm)",
  labName: "Manual lab name",
  labInstructions: "Lab instructions",
};
export function OpticalQuoteEditor({
  w,
  initialPrescription = "",
}: {
  w: W;
  initialPrescription?: string;
}) {
  const router = useRouter(),
    retry = useRef({ payload: "", key: "" });
  const old = w.original?.data as unknown as OpticalData | undefined;
  const newLine = (): OpticalLine => ({
    id: crypto.randomUUID(),
    category: "LENS",
    description: "",
    eye: "OU",
    serviceId: "",
    quantity: 1,
    stockId: "",
    lotId: "",
    responsibility: "PATIENT",
    itemSnapshot: null,
  });
  const [lines, setLines] = useState(() =>
      old ? old.lines.map((l) => ({ ...l, id: w.remake ? crypto.randomUUID() : l.id })) : [],
    ),
    [rx, setRx] = useState(
      w.prescriptions.some((p) => p.id === w.original?.prescriptionId)
        ? w.original!.prescriptionId
        : w.prescriptions.some((p) => p.id === initialPrescription)
          ? initialPrescription
          : "",
    ),
    [schedule, setSchedule] = useState(old?.invoiceData.feeScheduleId ?? ""),
    [pending, setPending] = useState(false),
    [dirty, setDirty] = useState(false),
    [reviewed, setReviewed] = useState(false),
    [error, setError] = useState("");
  useUnsavedPatientChanges(dirty);
  const expiry = new Date(w.today + "T00:00:00Z");
  expiry.setUTCDate(expiry.getUTCDate() + 14);
  function update(index: number, key: string, value: unknown) {
    setLines((rows) => rows.map((l, i) => (i === index ? { ...l, [key]: value } : l)));
    setDirty(true);
    setReviewed(false);
  }
  const price = (serviceId: string) =>
    w.rates.find((r) => r.scheduleId === schedule && r.serviceId === serviceId)?.amountMinor ??
    null;
  const total = lines.reduce((n, l) => n + (price(l.serviceId) ?? 0) * l.quantity, 0);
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
          get = (name: string) => String(fd.get(name) ?? "");
        const payload = {
          id: w.remake ? "" : (w.original?.id ?? ""),
          version: w.remake ? 0 : (w.original?.version ?? 0),
          patientId: w.patient.id,
          prescriptionId: rx,
          feeScheduleId: schedule,
          validUntil: get("validUntil"),
          notes: get("notes"),
          responsibilityNote: get("responsibilityNote"),
          selections: Object.fromEntries(
            Object.keys(selectionLabels).map((key) => [key, get(key)]),
          ),
          lines: lines.map((l) => ({
            id: l.id,
            category: l.category,
            description: l.description,
            eye: l.eye,
            serviceId: l.serviceId,
            quantity: l.quantity,
            stockId: l.stockId,
            lotId: l.lotId,
            responsibility: l.responsibility,
          })),
          remakeOfId: w.remake ? w.original!.id : (w.original?.remakeOfId ?? ""),
          remakeVersion: w.remake ? w.original!.version : 0,
          reason: get("reason"),
          reviewed: get("reviewed") === "on",
        };
        const serialized = JSON.stringify(payload);
        if (retry.current.payload !== serialized)
          retry.current = { payload: serialized, key: crypto.randomUUID() };
        setPending(true);
        setError("");
        try {
          const result = await opticalAction("QUOTE", {
            ...payload,
            operationKey: retry.current.key,
          });
          if (result.error) setError(result.error);
          else {
            setDirty(false);
            router.push(`/optical/${result.id}`);
            router.refresh();
          }
        } catch {
          setError("Unable to confirm save. Retry unchanged to check its result.");
        } finally {
          setPending(false);
        }
      }}
    >
      <p className="notice">
        Quotes do not reserve stock or post charges. Prices come from the selected fee schedule;
        saving shows the final quoted total before a separate issue step.
      </p>
      {w.remake && (
        <p className="notice">
          Linked remake of <Link href={`/optical/${w.original!.id}`}>the original order</Link>.
          Review services and fees, including any configured zero-price warranty service. This does
          not return stock or undo the original sale.
        </p>
      )}
      {(!w.schedules.length || !w.services.length) && (
        <p className="notice">
          An administrator must configure active optical billing services, a fee schedule and
          effective fees before quoting.{" "}
          {w.canConfigureFees && <Link href="/billing/catalog">Open fee catalog</Link>}
        </p>
      )}
      {rx && (
        <Link href={`/prescriptions/${rx}/release`} target="_blank" rel="noopener noreferrer">
          Review selected final prescription in a new tab
        </Link>
      )}
      <fieldset className="stack" disabled={pending}>
        <div className="form-grid">
          <Field label="Final prescription">
            <select required value={rx} onChange={(e) => setRx(e.target.value)}>
              <option value="">Choose a current final prescription</option>
              {w.prescriptions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.kind === "SPECTACLE" ? "Spectacle" : "Contact lens"} ·{" "}
                  {p.issuedAt.toISOString().slice(0, 10)} · {p.providerName} · {p.id.slice(-6)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Fee schedule">
            <select required value={schedule} onChange={(e) => setSchedule(e.target.value)}>
              <option value="">Choose a fee schedule</option>
              {w.schedules.map((s) => (
                <option value={s.id} key={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Quote valid through">
            <input
              required
              type="date"
              name="validUntil"
              min={w.today}
              defaultValue={old?.validUntil ?? expiry.toISOString().slice(0, 10)}
            />
          </Field>
        </div>
        {!w.prescriptions.length && (
          <p className="notice">
            Issue a current final prescription before creating an optical quote.
          </p>
        )}
        <div className="form-grid">
          {Object.entries(selectionLabels).map(([key, label]) => (
            <Field key={key} label={label}>
              {key === "labInstructions" ? (
                <textarea name={key} defaultValue={old?.selections[key] ?? ""} maxLength={2000} />
              ) : (
                <input
                  name={key}
                  defaultValue={old?.selections[key as keyof typeof old.selections] ?? ""}
                  maxLength={key === "frame" ? 300 : 200}
                />
              )}
            </Field>
          ))}
        </div>
        <h2>Products and services</h2>
        <p>
          Use whole stock units (for example frames or boxes). Confirm lens SKU, eye and parameters
          against the final prescription; no unit conversion or lens matching is inferred.
        </p>
        {lines.map((l, index) => (
          <section
            className="subcard padded stack"
            key={l.id}
            aria-label={`Optical line ${index + 1}`}
          >
            <h3>Line {index + 1}</h3>
            <div className="form-grid">
              <Field label="Product category">
                <select
                  value={l.category}
                  onChange={(e) => update(index, "category", e.target.value)}
                >
                  {["FRAME", "LENS", "CONTACT_LENS", "SERVICE"].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
              <Field label="Product description">
                <input
                  value={l.description}
                  onChange={(e) => update(index, "description", e.target.value)}
                  required
                  minLength={2}
                  maxLength={200}
                />
              </Field>
              <Field label="Eye">
                <select value={l.eye} onChange={(e) => update(index, "eye", e.target.value)}>
                  {["OD", "OS", "OU", "NA"].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
              <Field label="Billing service">
                <select
                  value={l.serviceId}
                  onChange={(e) => update(index, "serviceId", e.target.value)}
                  required
                >
                  <option value="">Choose catalog service</option>
                  {w.services.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} · {s.name}
                      {price(s.id) === null ? " · No fee" : ` · ${money(price(s.id)!)}`}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Quantity (stock / billing units)">
                <input
                  type="number"
                  min={1}
                  max={999}
                  required
                  value={l.quantity}
                  onChange={(e) =>
                    update(
                      index,
                      "quantity",
                      Math.min(999, Math.max(0, Number(e.target.value) || 0)),
                    )
                  }
                />
              </Field>
              <Field
                label="Stock / lot"
                hint="Lab-manufactured and service-only lines can have no clinic stock."
              >
                <select
                  value={l.stockId ? `${l.stockId}|${l.lotId}` : ""}
                  onChange={(e) => {
                    const [stockId = "", lotId = ""] = e.target.value.split("|");
                    setLines((rows) =>
                      rows.map((r, i) => (i === index ? { ...r, stockId, lotId } : r)),
                    );
                    setDirty(true);
                    setReviewed(false);
                  }}
                >
                  <option value="">No clinic stock / manual lab</option>
                  {w.stocks.map((s) => (
                    <option key={`${s.stockId}|${s.lotId}`} value={`${s.stockId}|${s.lotId}`}>
                      {s.sku} · {s.variant} · {s.location} · {s.lotCode || "Unassigned"} ·{" "}
                      {s.available} {s.unit} available
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Charge responsibility">
                <select
                  value={l.responsibility}
                  onChange={(e) => update(index, "responsibility", e.target.value)}
                >
                  <option value="PATIENT">Patient responsibility confirmed</option>
                  <option value="INSURANCE_PENDING">
                    Insurance pending — not patient responsibility
                  </option>
                </select>
              </Field>
            </div>
            <p>
              Estimated line:{" "}
              {price(l.serviceId) === null
                ? "Fee unavailable"
                : money(price(l.serviceId)! * l.quantity)}
            </p>
            <button
              type="button"
              className="button secondary"
              onClick={() => {
                setLines((rows) => rows.filter((_, i) => i !== index));
                setDirty(true);
                setReviewed(false);
              }}
            >
              Remove line {index + 1}
            </button>
          </section>
        ))}
        <button
          type="button"
          className="button secondary"
          disabled={lines.length >= 20}
          onClick={() => {
            setLines((rows) => [...rows, newLine()]);
            setDirty(true);
            setReviewed(false);
          }}
        >
          Add product or service
        </button>
        <p>
          <strong>Estimated total: {money(total)}</strong> · USD · No automatic tax or discount
          calculations. Configure explicit catalog fees where applicable.
        </p>
        <Field label="Responsibility basis">
          <textarea
            name="responsibilityNote"
            required
            minLength={3}
            maxLength={1000}
            defaultValue={old?.invoiceData.responsibilityNote ?? ""}
          />
        </Field>
        <Field label="Patient / order notes">
          <textarea name="notes" maxLength={2000} defaultValue={old?.notes ?? ""} />
        </Field>
        <Field label="Quote review reason">
          <textarea name="reason" required minLength={3} maxLength={500} />
        </Field>
        <label className="check">
          <input
            type="checkbox"
            name="reviewed"
            required
            checked={reviewed}
            onChange={(e) => setReviewed(e.target.checked)}
          />{" "}
          I reviewed the patient, prescription, product/eye/stock units, measurements, quoted fees
          and responsibility basis.
        </label>
        {error && (
          <p role="alert" className="notice">
            {error}
          </p>
        )}
        <button
          className="button primary"
          type="submit"
          disabled={!lines.length || !w.prescriptions.length}
        >
          {pending ? "Saving…" : "Save quote without posting"}
        </button>
      </fieldset>
    </form>
  );
}

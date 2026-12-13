"use client";
import { useState } from "react";
import Link from "next/link";
import { billingAction } from "@/app/billing-actions";
import { money, type CatalogData } from "@/lib/billing/contract";
export function CatalogEditor({ initial, editable }: { initial: CatalogData; editable: boolean }) {
  const [adding, setAdding] = useState(!initial.services.length),
    [data, setData] = useState(initial),
    [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  async function run(operation: string, input: unknown, form: HTMLFormElement) {
    setPending(true);
    setError("");
    setMessage("");
    try {
      const r = await billingAction(operation, input);
      if (!r.ok) setError(r.error);
      else if (r.catalog) {
        setData(r.catalog);
        form.reset();
        setMessage("Catalog saved. Existing invoice fees are unchanged.");
      }
    } catch {
      setError("Connection unavailable. Your entries remain here; retry when connected.");
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="billing-stack">
      <Link href="/billing">← Billing</Link>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      <section className="card padded">
        <h2>Services</h2>
        <p className="muted">
          Use your own local service identifiers. Procedure codes are optional staff-entered
          references, not a validated coding dictionary.
        </p>
        {!data.services.length && (
          <p>No services configured. An administrator can add services and fees below.</p>
        )}
        {data.services.map((s) => (
          <details key={s.id}>
            <summary>
              {s.code} · {s.name}
              {!s.active ? " · Inactive" : ""}
            </summary>
            {editable ? (
              <form
                className="billing-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = e.currentTarget,
                    v = new FormData(f);
                  void run(
                    "SERVICE",
                    {
                      id: s.id,
                      version: s.version,
                      code: v.get("code"),
                      name: v.get("name"),
                      procedureCode: v.get("procedureCode"),
                      active: v.get("active") === "on",
                    },
                    f,
                  );
                }}
              >
                <fieldset disabled={pending}>
                  <label>
                    Local service code
                    <input name="code" required defaultValue={s.code} maxLength={30} />
                  </label>
                  <label>
                    Service name
                    <input name="name" required defaultValue={s.name} maxLength={150} />
                  </label>
                  <label>
                    Procedure code
                    <input name="procedureCode" defaultValue={s.procedureCode} maxLength={30} />
                  </label>
                  <label className="billing-check">
                    <input type="checkbox" name="active" defaultChecked={s.active} />
                    Active
                  </label>
                  <button className="button secondary">Save service</button>
                </fieldset>
              </form>
            ) : (
              <p>Procedure code: {s.procedureCode || "Not set"}</p>
            )}
          </details>
        ))}
        {editable && (
          <details open={adding} onToggle={(e) => setAdding(e.currentTarget.open)}>
            <summary>Add service</summary>
            <form
              className="billing-form"
              onSubmit={(e) => {
                e.preventDefault();
                const f = e.currentTarget,
                  v = new FormData(f);
                void run(
                  "SERVICE",
                  {
                    version: 0,
                    code: v.get("code"),
                    name: v.get("name"),
                    procedureCode: v.get("procedureCode"),
                    active: true,
                  },
                  f,
                );
              }}
            >
              <fieldset disabled={pending}>
                <label>
                  Local service code
                  <input name="code" required pattern="[A-Za-z0-9._-]+" maxLength={30} />
                </label>
                <label>
                  Service name
                  <input name="name" required maxLength={150} />
                </label>
                <label>
                  Procedure code (optional)
                  <input name="procedureCode" maxLength={30} />
                </label>
                <button className="button primary">Add service</button>
              </fieldset>
            </form>
          </details>
        )}
      </section>
      <section className="card padded">
        <h2>Fee schedules</h2>
        {data.schedules.map((s) => (
          <p key={s.id}>
            {s.name} · revision {s.version}
          </p>
        ))}
        {editable && (
          <form
            className="billing-form"
            onSubmit={(e) => {
              e.preventDefault();
              const f = e.currentTarget;
              void run("SCHEDULE", { name: new FormData(f).get("name") }, f);
            }}
          >
            <fieldset disabled={pending}>
              <label>
                New schedule name
                <input name="name" required maxLength={100} />
              </label>
              <button className="button secondary">Add fee schedule</button>
            </fieldset>
          </form>
        )}
      </section>
      <section className="card padded">
        <h2>Date-effective prices</h2>
        <p className="muted">
          Prices are selected by date of service. A correction for the same date creates a new
          revision and retains the original price.
        </p>
        {editable && (
          <form
            className="billing-form"
            onSubmit={(e) => {
              e.preventDefault();
              const f = e.currentTarget,
                v = new FormData(f),
                scheduleId = String(v.get("scheduleId"));
              void run(
                "RATE",
                {
                  scheduleId,
                  serviceId: v.get("serviceId"),
                  version: data.schedules.find((s) => s.id === scheduleId)?.version,
                  effectiveFrom: v.get("effectiveFrom"),
                  amount: v.get("amount"),
                },
                f,
              );
            }}
          >
            <fieldset disabled={pending || !data.services.length || !data.schedules.length}>
              <label>
                Fee schedule
                <select name="scheduleId" required aria-label="Fee schedule">
                  {data.schedules
                    .filter((s) => s.active)
                    .map((s) => (
                      <option value={s.id} key={s.id}>
                        {s.name}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Service
                <select name="serviceId" required aria-label="Service">
                  {data.services
                    .filter((s) => s.active)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.code} · {s.name}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Effective from
                <input name="effectiveFrom" type="date" required />
              </label>
              <label>
                Price (USD)
                <input
                  name="amount"
                  inputMode="decimal"
                  pattern="[0-9]+(\.[0-9]{1,2})?"
                  required
                  placeholder="0.00"
                />
              </label>
              <button className="button primary">Save price revision</button>
            </fieldset>
          </form>
        )}
        <div className="billing-table">
          <table>
            <thead>
              <tr>
                <th>Service</th>
                <th>Schedule</th>
                <th>Effective</th>
                <th>Price</th>
                <th>Revision</th>
                <th>Recorded by</th>
              </tr>
            </thead>
            <tbody>
              {data.rates.map((r) => (
                <tr key={r.id}>
                  <td>{data.services.find((s) => s.id === r.serviceId)?.code}</td>
                  <td>{data.schedules.find((s) => s.id === r.scheduleId)?.name}</td>
                  <td>{r.effectiveFrom}</td>
                  <td>{money(r.amountMinor)}</td>
                  <td>
                    {r.revision}
                    {data.rates.some((n) => n.supersedesId === r.id) ? " · Superseded" : ""}
                  </td>
                  <td>{r.actorName}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

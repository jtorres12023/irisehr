"use client";
import { useState } from "react";
import type { orderCatalogWorkspace } from "@/lib/orders/service";
import { ClinicalOrderForm } from "./clinical-order-form";
import { Field } from "./forms";
type W = Awaited<ReturnType<typeof orderCatalogWorkspace>>;
export function ClinicalOrderCatalog({ w }: { w: W }) {
  const [id, setId] = useState(""),
    c = w.current.find((c) => c.catalogId === id);
  return (
    <div className="stack">
      <section className="card padded">
        <h2>Catalog items</h2>
        <p>
          Use local test names and codes. No test is automatically ordered or assigned a follow-up
          interval.
        </p>
        <button className="button secondary" onClick={() => setId("")}>
          New catalog item
        </button>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Code / test</th>
                <th>Type</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {w.current.map((r) => (
                <tr key={r.id}>
                  <td>
                    <strong>{r.code}</strong> · {r.name}
                    <p>Version {r.version}</p>
                  </td>
                  <td>{r.kind.replaceAll("_", " ").toLowerCase()}</td>
                  <td>{r.active ? "Active" : "Inactive"}</td>
                  <td>
                    <button className="button secondary" onClick={() => setId(r.catalogId)}>
                      Edit {r.code}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!w.current.length && (
          <p>No test catalog items yet. Add the practice's first reviewed definition below.</p>
        )}
      </section>
      <section className="card padded" aria-label="Catalog editor">
        <h2>{c ? `Revise ${c.code}` : "New catalog item"}</h2>
        <ClinicalOrderForm
          key={c?.id ?? "new"}
          kind="CATALOG"
          submit="Save catalog version"
          payload={(fd) => ({
            catalogId: c?.catalogId ?? "",
            version: c?.version ?? 0,
            code: c?.code ?? String(fd.get("code") ?? ""),
            name: String(fd.get("name") ?? ""),
            kind: String(fd.get("kind") ?? ""),
            instructions: String(fd.get("instructions") ?? ""),
            active: fd.get("active") === "on",
          })}
        >
          <div className="form-grid">
            <Field label="Local test code">
              <input
                name="code"
                required
                pattern="[A-Z0-9][A-Z0-9._-]*"
                maxLength={40}
                defaultValue={c?.code ?? ""}
                readOnly={!!c}
              />
            </Field>
            <Field label="Test name">
              <input
                name="name"
                required
                minLength={3}
                maxLength={160}
                defaultValue={c?.name ?? ""}
              />
            </Field>
            <Field label="Test type">
              <select name="kind" defaultValue={c?.kind ?? "INTERNAL_TEST"}>
                <option value="INTERNAL_TEST">Internal test</option>
                <option value="EXTERNAL_TEST">External test</option>
                <option value="REFERRAL">Referral / outside consultation</option>
              </select>
            </Field>
          </div>
          <Field label="Catalog instructions">
            <textarea name="instructions" maxLength={2000} defaultValue={c?.instructions ?? ""} />
          </Field>
          <label className="check">
            <input name="active" type="checkbox" defaultChecked={c?.active ?? true} />
            Active for new orders
          </label>
        </ClinicalOrderForm>
      </section>
      <details className="card padded">
        <summary>Catalog revision history · {w.revisions.length}</summary>
        {w.revisions.map((r) => (
          <div className="subcard padded" key={r.id}>
            <strong>
              {r.code} · {r.name} · version {r.version}
            </strong>
            <p>
              {r.active ? "Active" : "Inactive"} · {r.actorName} · {r.createdAt.toISOString()}
            </p>
            <p className="preserve">{r.instructions}</p>
            <p className="preserve">{r.reason}</p>
          </div>
        ))}
      </details>
    </div>
  );
}

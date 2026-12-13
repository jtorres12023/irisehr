"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import {
  activityCategories,
  type ActivityCategory,
  type ActivityItem,
  type ActivityPage,
} from "@/lib/patient-activity-types";
import { recordStamp } from "@/lib/format";
export function PatientActivity({ patientId }: { patientId: string }) {
  const [category, setCategory] = useState<ActivityCategory>("changes");
  const [items, setItems] = useState<ActivityItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setItems([]);
    setCursor(null);
    setPending(true);
    setError("");
    void fetch(`/api/patients/${patientId}/activity?category=${category}`, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        return response.json() as Promise<ActivityPage>;
      })
      .then((data) => {
        setItems(data.items);
        setCursor(data.nextCursor);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError("Activity could not be loaded. Retry to see the recorded events.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setPending(false);
      });
    return () => controller.abort();
  }, [patientId, category, retry]);
  async function more() {
    setPending(true);
    setError("");
    try {
      const response = await fetch(
        `/api/patients/${patientId}/activity?category=${category}&cursor=${encodeURIComponent(cursor!)}`,
        { cache: "no-store" },
      );
      if (!response.ok) throw new Error();
      const data: ActivityPage = await response.json();
      setItems((old) => [...old, ...data.items]);
      setCursor(data.nextCursor);
    } catch {
      setError("More activity could not be loaded. Retry to continue.");
    } finally {
      setPending(false);
    }
  }
  return (
    <section className="card padded patient-activity" aria-labelledby="patient-activity-title">
      <div className="history-section-heading">
        <div>
          <h2 id="patient-activity-title">Patient activity</h2>
          <p className="muted-text">Recorded actions, most recent first. Times are shown in UTC.</p>
        </div>
        <button
          type="button"
          className="button secondary"
          disabled={pending}
          onClick={() => setRetry((value) => value + 1)}
        >
          Refresh activity
        </button>
      </div>
      <div className="activity-filters" role="group" aria-label="Filter patient activity">
        {Object.entries(activityCategories).map(([key, label]) => (
          <button
            type="button"
            key={key}
            className="button secondary"
            aria-pressed={category === key}
            disabled={pending}
            onClick={() => setCategory(key as ActivityCategory)}
          >
            {label}
          </button>
        ))}
      </div>
      {error && (
        <div className="notice error" role="alert">
          {error}
          <button
            type="button"
            className="text-link"
            disabled={pending}
            onClick={() => (cursor ? void more() : setRetry((value) => value + 1))}
          >
            Retry activity
          </button>
        </div>
      )}
      <ol className="activity-list">
        {items.map((item) => (
          <li key={item.id}>
            <div className="activity-entry-heading">
              <strong>{item.action.toLowerCase().replaceAll("_", " ")}</strong>
              <span className="activity-category">{item.category}</span>
            </div>
            <p className="history-review-meta">
              <time dateTime={item.at}>{recordStamp(item.at)}</time> · {item.actor}
            </p>
            <p className="activity-record">
              {item.href ? <Link href={item.href}>{item.record}</Link> : item.record}
            </p>
            {!!item.changes.length && (
              <details>
                <summary>View changes</summary>
                {item.changes.map((change) => (
                  <div className="activity-diff" key={change.label}>
                    <h3>{change.label}</h3>
                    <div className="form-grid">
                      <div>
                        <h4>Before</h4>
                        <p className="preserve">{change.before}</p>
                      </div>
                      <div>
                        <h4>After</h4>
                        <p className="preserve">{change.after}</p>
                      </div>
                    </div>
                  </div>
                ))}
              </details>
            )}
          </li>
        ))}
      </ol>
      {pending && <p role="status">Loading activity…</p>}
      {!pending && !error && !items.length && (
        <p className="muted-text">
          No recorded {category === "all" ? "activity" : category} for this patient.
        </p>
      )}
      {cursor && (
        <button
          type="button"
          className="button secondary"
          disabled={pending}
          onClick={() => void more()}
        >
          Load older activity
        </button>
      )}
    </section>
  );
}

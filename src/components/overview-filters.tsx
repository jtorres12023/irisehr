"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";

type Option = { id: string; name: string };
export function OverviewFilters({
  provider,
  location,
  providers,
  locations,
  ownProvider,
  appliedSummary,
}: {
  provider: string;
  location: string;
  providers: Option[];
  locations: Option[];
  ownProvider?: string;
  appliedSummary: string;
}) {
  // The server keys this component by practice and applied scope, so URL/history
  // changes replace draft selections rather than retaining uncontrolled values.
  const [draftProvider, setProvider] = useState(provider);
  const [draftLocation, setLocation] = useState(location);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const changed = draftProvider !== provider || draftLocation !== location;
  const applied = !!(provider || location);
  const feedback = pending
    ? "Updating patient queue…"
    : changed
      ? "Changes not applied. Apply to update the queue."
      : "";
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !changed) return;
    const query = new URLSearchParams();
    if (draftProvider) query.set("provider", draftProvider);
    if (draftLocation) query.set("location", draftLocation);
    startTransition(() => router.push(query.size ? `/?${query}` : "/", { scroll: false }));
  }
  return (
    <form
      method="get"
      action="/"
      className="overview-filters"
      aria-label="Filter patient queue"
      onSubmit={apply}
    >
      <div className="overview-filter">
        <label htmlFor="overview-provider">Provider</label>
        <select
          id="overview-provider"
          name="provider"
          value={draftProvider}
          disabled={pending}
          onChange={(event) => setProvider(event.target.value)}
        >
          <option value="">All providers</option>
          {provider && !providers.some((p) => p.id === provider) && (
            <option value={provider}>Unavailable provider</option>
          )}
          {providers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.id === ownProvider ? `My patients · ${p.name}` : p.name}
            </option>
          ))}
        </select>
      </div>
      <div className="overview-filter">
        <label htmlFor="overview-location">Location</label>
        <select
          id="overview-location"
          name="location"
          value={draftLocation}
          disabled={pending}
          onChange={(event) => setLocation(event.target.value)}
        >
          <option value="">All locations</option>
          {location && !locations.some((l) => l.id === location) && (
            <option value={location}>Unavailable location</option>
          )}
          {locations.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      </div>
      <button className="button secondary small" type="submit" disabled={pending}>
        {pending ? "Applying…" : "Apply"}
      </button>
      {(applied || changed) && (
        <Link
          href="/"
          className="overview-reset"
          aria-disabled={pending || undefined}
          onNavigate={(event) => {
            event.preventDefault();
            if (pending) return;
            if (applied) startTransition(() => router.push("/", { scroll: false }));
            else {
              setProvider("");
              setLocation("");
            }
          }}
        >
          Clear filters
        </Link>
      )}
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {feedback || `Showing ${appliedSummary}`}
      </span>
      {feedback && (
        <p className="overview-filter-feedback" aria-hidden="true">
          {feedback}
        </p>
      )}
    </form>
  );
}

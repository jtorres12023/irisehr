"use client";

import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

export function PatientDirectorySearch({ query }: { query: string }) {
  const [draft, setDraft] = useState(query);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  return (
    <form
      className="search-form"
      action="/patients"
      method="get"
      aria-label="Search patient directory"
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        const q = draft.trim().slice(0, 100);
        startTransition(() =>
          router.push(q ? `/patients?${new URLSearchParams({ q })}` : "/patients"),
        );
      }}
    >
      <Search size={18} aria-hidden="true" />
      <input
        name="q"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        disabled={pending}
        maxLength={100}
        placeholder="Search name, record number, or phone…"
        aria-label="Search patients"
      />
      <button className="button secondary small" disabled={pending}>
        {pending ? "Searching…" : "Search"}
      </button>
    </form>
  );
}

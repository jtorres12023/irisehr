import type { ReactNode } from "react";
import Link from "next/link";
import { Plus, Search } from "lucide-react";

export function PageHeading({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {action}
    </div>
  );
}
export function NewPatientLink() {
  return (
    <Link href="/patients/new" className="button primary">
      <Plus size={17} /> Add patient
    </Link>
  );
}
export function Badge({ status }: { status: string }) {
  return (
    <span className={`badge ${status.toLowerCase()}`}>
      {status.replaceAll("_", " ").toLowerCase()}
    </span>
  );
}
export function Empty({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <Search size={28} />
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  );
}
export function NoAccess() {
  return (
    <section className="card empty">
      <h2>Access is limited</h2>
      <p>Your practice role does not include this workspace.</p>
      <Link className="button secondary" href="/">
        Return to overview
      </Link>
    </section>
  );
}

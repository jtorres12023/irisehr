import Link from "next/link";
export default function NotFound() {
  return (
    <main className="empty">
      <h1>Record not found.</h1>
      <p>This record may not exist or may belong to another practice.</p>
      <Link className="button secondary" href="/">
        Return to overview
      </Link>
    </main>
  );
}

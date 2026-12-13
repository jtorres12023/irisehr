"use client";
export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <section className="card empty">
      <h2>The workspace could not be loaded.</h2>
      <p>
        Check the local database and try again. No successful save should be assumed until it is
        confirmed.
      </p>
      <button className="button primary" onClick={reset}>
        Try again
      </button>
    </section>
  );
}

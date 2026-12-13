import Link from "next/link";
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <div className="portal-shell">
      <div className="synthetic-banner">SYNTHETIC PATIENT PORTAL · Local development only</div>
      <header className="portal-header">
        <Link href="/portal" className="portal-brand">
          iris. <span>Patient portal</span>
        </Link>
        <Link href="/portal/login">Patient sign-in</Link>
      </header>
      <main className="portal-main">{children}</main>
    </div>
  );
}

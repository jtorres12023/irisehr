"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useFormStatus } from "react-dom";
import type { Role } from "@prisma/client";
import {
  Clock3,
  Package,
  BarChart3,
  CalendarDays,
  ListTodo,
  Receipt,
  LayoutDashboard,
  UsersRound,
  FileCheck2,
  ShieldCheck,
  Settings2,
  Eye,
  Search,
  Radio,
  Menu,
  X,
  LogOut,
} from "lucide-react";
import { logoutAction, switchPracticeAction } from "@/app/actions";

type NavigationProps = {
  name: string;
  practiceName: string;
  practiceId: string;
  memberships: { id: string; name: string }[];
  admin: boolean;
  clinical: boolean;
  roles: Role[];
  timekeepingManager?: boolean;
};
const mobileQuery = "(max-width: 720px)";
function subscribeMobile(change: () => void) {
  const query = window.matchMedia(mobileQuery);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
}
const mobileSnapshot = () => window.matchMedia(mobileQuery).matches;
const serverSnapshot = () => false;
function initials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0] || "")
    .join("")
    .toLocaleUpperCase();
}
const roleLabels: Record<Role, string> = {
  OPTOMETRIST: "Optometrist",
  TECHNICIAN: "Technician",
  FRONT_DESK: "Front desk",
  ADMIN: "Admin",
};

function Brand({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <Link className="rail-brand" href="/" aria-label="Iris overview" onClick={onNavigate}>
      <span className="rail-brand-icon">
        <Eye size={22} aria-hidden="true" />
      </span>
      <span>
        iris<span className="rail-brand-dot">.</span>
      </span>
    </Link>
  );
}
function SwitchButton() {
  const { pending } = useFormStatus();
  return (
    <button className="rail-switch-submit" disabled={pending}>
      {pending ? "Switching…" : "Switch practice"}
    </button>
  );
}
function SignOutButton() {
  const { pending } = useFormStatus();
  return (
    <button className="rail-signout" disabled={pending}>
      <LogOut size={17} aria-hidden="true" />
      <span>{pending ? "Signing out…" : "Sign out"}</span>
    </button>
  );
}
function PracticePicker({
  practiceId,
  practiceName,
  memberships,
}: Pick<NavigationProps, "practiceId" | "practiceName" | "memberships">) {
  const [selected, setSelected] = useState(practiceId);
  useEffect(() => {
    setSelected(practiceId);
  }, [practiceId]);
  const selectedName = memberships.find((m) => m.id === selected)?.name || practiceName;
  const changed = selected !== practiceId;
  return (
    <div className="rail-practice">
      {memberships.length > 1 ? (
        <form
          action={switchPracticeAction}
          data-workspace-navigation="true"
          aria-label="Switch practice"
        >
          <label htmlFor="rail-practice-select" className="rail-context-label">
            Practice
          </label>
          <div className="rail-practice-control">
            <span className="rail-practice-initials" aria-hidden="true">
              {initials(selectedName)}
            </span>
            <select
              id="rail-practice-select"
              name="practiceId"
              value={selected}
              onChange={(event) => setSelected(event.target.value)}
            >
              {memberships.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
          {changed && (
            <div className="rail-practice-confirm">
              <p>
                Current practice: <strong>{practiceName}</strong>
              </p>
              <SwitchButton />
            </div>
          )}
        </form>
      ) : (
        <>
          <span className="rail-context-label">Practice</span>
          <div className="rail-single-practice">
            <span className="rail-practice-initials" aria-hidden="true">
              {initials(practiceName)}
            </span>
            <strong>{practiceName}</strong>
          </div>
        </>
      )}
    </div>
  );
}

function RailContent({
  name,
  practiceName,
  practiceId,
  memberships,
  admin,
  clinical,
  roles,
  timekeepingManager,
  onNavigate,
}: NavigationProps & { onNavigate?: () => void }) {
  const pathname = usePathname();
  const clinicLinks = [
    { href: "/", label: "Overview", icon: LayoutDashboard },
    { href: "/schedule", label: "Schedule", icon: CalendarDays },
    { href: "/work", label: "Work queues", icon: ListTodo },
    { href: "/staff", label: "Staff & coverage", icon: UsersRound },
    { href: "/patients", label: "Patients", icon: UsersRound },
    { href: "/inventory", label: "Inventory", icon: Package },
    { href: "/reports", label: "Reports", icon: BarChart3 },
    ...(roles.some((role) => ["ADMIN", "FRONT_DESK", "OPTOMETRIST"].includes(role))
      ? [
          { href: "/insurance", label: "Insurance preparation", icon: ShieldCheck },
          { href: "/billing", label: "Billing", icon: Receipt },
          { href: "/optical", label: "Optical orders", icon: Package },
        ]
      : []),
    ...(!clinical
      ? [{ href: "/prescriptions/releases", label: "Prescription releases", icon: FileCheck2 }]
      : []),
    ...(clinical
      ? [
          { href: "/orders", label: "Results & follow-through", icon: FileCheck2 },
          { href: "/prescriptions", label: "Prescriptions", icon: FileCheck2 },
          { href: "/imports", label: "Instrument inbox", icon: Radio },
        ]
      : []),
  ];
  const main = [
    ...(roles.length ? clinicLinks : []),
    { href: "/time-clock", label: "My time clock", icon: Clock3 },
    { href: "/timesheets", label: "My timesheets", icon: Clock3 },
    ...(timekeepingManager
      ? [{ href: "/timekeeping", label: "Timekeeping review", icon: Clock3 }]
      : []),
  ];
  const administration = [
    { href: "/accounting", label: "Accounting", icon: Receipt },
    { href: "/audit", label: "Audit trail", icon: ShieldCheck },
    { href: "/settings", label: "Practice settings", icon: Settings2 },
  ];
  const active = (href: string) =>
    href === "/"
      ? pathname === "/"
      : pathname === href ||
        pathname.startsWith(href + "/") ||
        (href === "/patients" && pathname.startsWith("/encounters/")) ||
        (href === "/billing" &&
          (pathname.startsWith("/claims") ||
            pathname.startsWith("/remittances") ||
            pathname.startsWith("/collections") ||
            pathname.startsWith("/statements")));
  const navigationLink = ({ href, label, icon: Icon }: (typeof main)[number]) => (
    <Link
      key={href}
      href={href}
      className={`rail-link ${active(href) ? "is-current" : ""}`}
      aria-current={active(href) ? "page" : undefined}
      onClick={onNavigate}
    >
      <Icon size={19} strokeWidth={1.7} aria-hidden="true" />
      <span>{label}</span>
    </Link>
  );
  const role =
    (["OPTOMETRIST", "TECHNICIAN", "FRONT_DESK", "ADMIN"] as Role[])
      .filter((r) => roles.includes(r))
      .map((r) => roleLabels[r])
      .join(" · ") || "Staff timekeeping";
  return (
    <>
      <div className="rail-head">
        <PracticePicker
          practiceId={practiceId}
          practiceName={practiceName}
          memberships={memberships}
        />
      </div>
      <div className="rail-scroll">
        <nav className="rail-primary" aria-label="Main navigation">
          {main.map(navigationLink)}
        </nav>
        {admin && (
          <nav className="rail-administration" aria-labelledby="rail-administration-title">
            <h2 id="rail-administration-title">Administration</h2>
            {administration.map(navigationLink)}
          </nav>
        )}
      </div>
      <div className="rail-account">
        <div className="rail-identity">
          <span className="rail-user-avatar" aria-hidden="true">
            {initials(name.replace(/^Dr\.?\s+/i, ""))}
          </span>
          <div>
            <strong>{name}</strong>
            <span>{role}</span>
          </div>
        </div>
        <form action={logoutAction} data-workspace-navigation="true">
          <SignOutButton />
        </form>
      </div>
    </>
  );
}

export function Navigation(props: NavigationProps) {
  const mobile = useSyncExternalStore(subscribeMobile, mobileSnapshot, serverSnapshot);
  const pathname = usePathname();
  const dialog = useRef<HTMLDialogElement>(null),
    menuButton = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  function close() {
    if (dialog.current?.open) dialog.current.close();
    setOpen(false);
  }
  useEffect(() => {
    if (dialog.current?.open) dialog.current.close();
    setOpen(false);
  }, [pathname, props.practiceId, mobile]);
  if (!mobile)
    return (
      <aside className="app-sidebar no-print" aria-label="Practice workspace">
        <div className="rail-desktop-brand">
          <Brand />
        </div>
        <RailContent {...props} />
      </aside>
    );
  return (
    <>
      <header className="rail-mobile-header no-print">
        <Brand />
        <button
          ref={menuButton}
          className="rail-menu-trigger"
          aria-label="Open navigation"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls="mobile-navigation"
          onClick={() => {
            dialog.current?.showModal();
            setOpen(true);
          }}
        >
          <Menu size={20} aria-hidden="true" />
          <span>Menu</span>
        </button>
      </header>
      <dialog
        ref={dialog}
        id="mobile-navigation"
        className="rail-mobile-dialog no-print"
        aria-labelledby="mobile-navigation-title"
        onClose={() => {
          setOpen(false);
          menuButton.current?.focus();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            const rect = event.currentTarget.getBoundingClientRect();
            if (
              event.clientX < rect.left ||
              event.clientX > rect.right ||
              event.clientY < rect.top ||
              event.clientY > rect.bottom
            )
              close();
          }
        }}
      >
        <div className="rail-mobile-panel">
          <div className="rail-drawer-heading">
            <h2 id="mobile-navigation-title">Navigation</h2>
            <button className="rail-close" aria-label="Close navigation" onClick={close}>
              <X size={21} aria-hidden="true" />
            </button>
          </div>
          <RailContent {...props} onNavigate={close} />
        </div>
      </dialog>
    </>
  );
}

export function Topbar({
  practiceName,
  patients = true,
}: {
  practiceName: string;
  patients?: boolean;
}) {
  return (
    <>
      <div className="synthetic-banner no-print">
        <span>SYNTHETIC DATA ONLY</span> Development preview · Not approved for patient care
      </div>
      <header className="topbar no-print">
        <div className="breadcrumb">
          Workspace <span>/</span> {practiceName}
        </div>
        {patients && (
          <Link href="/patients" className="search-link">
            <Search size={16} /> Find a patient
          </Link>
        )}
      </header>
    </>
  );
}

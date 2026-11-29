import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { ArrowUpRight, Menu, X, type LucideIcon } from "lucide-react";
import BarangayLogo from "./BarangayLogo";

export type NavigationItem = [string, string, LucideIcon, string?];

export default function StaffNavigation({
  links,
}: {
  links: NavigationItem[];
}) {
  const [open, setOpen] = useState(false);
  const sidebar = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const { pathname } = useLocation();
  const previous = useRef(pathname);
  const select = (event: MouseEvent<HTMLAnchorElement>) => {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    setOpen(false);
    document.getElementById("main-content")?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (previous.current === pathname) return;
    previous.current = pathname;
    setOpen(false);
    document.getElementById("main-content")?.focus({ preventScroll: true });
  }, [pathname]);
  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        toggle.current?.focus();
      }
    };
    const outside = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !sidebar.current?.contains(event.target)
      )
        setOpen(false);
    };
    document.addEventListener("keydown", escape);
    document.addEventListener("pointerdown", outside);
    return () => {
      document.removeEventListener("keydown", escape);
      document.removeEventListener("pointerdown", outside);
    };
  }, [open]);
  return (
    <aside
      ref={sidebar}
      className={open ? "menu-open" : ""}
      aria-label="Workspace navigation"
    >
      <Link className="brand" to="/" onClick={select}>
        <BarangayLogo size={56} />
        <span className="brand-copy">
          <strong>BIMS</strong>
          <span>Barangay Information System</span>
        </span>
      </Link>
      <button
        ref={toggle}
        type="button"
        className="mobile-menu"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls="staff-navigation"
      >
        {open ? (
          <X size={20} aria-hidden="true" />
        ) : (
          <Menu size={20} aria-hidden="true" />
        )}
        {open ? "Close navigation" : "Open navigation"}
      </button>
      <nav id="staff-navigation" aria-label="Main navigation">
        {links.map(([to, label, Icon, group]) => (
          <div className="navigation-item" key={to}>
            {group && <p className="navigation-label">{group}</p>}
            <NavLink end={to === "/"} to={to} title={label} onClick={select}>
              <Icon size={19} strokeWidth={1.7} aria-hidden="true" />
              <span>{label}</span>
              <ArrowUpRight
                className="navigation-arrow"
                size={15}
                aria-hidden="true"
              />
            </NavLink>
          </div>
        ))}
      </nav>
      <p className="sidebar-note">
        STAFF WORKSPACE
        <br />
        Community. Records. Service.
      </p>
    </aside>
  );
}

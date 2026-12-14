import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  LogOut,
  Menu,
  Moon,
  Sun,
  X,
  type LucideIcon,
} from "lucide-react";
import BarangayLogo from "./BarangayLogo";
import { useTheme } from "../ThemeProvider";
import "./staff-navigation.css";

export type NavigationItem = [string, string, LucideIcon, string?];

type NavigationGroup = {
  label: string | null;
  items: NavigationItem[];
};

function organizeLinks(links: NavigationItem[]): NavigationGroup[] {
  const groups: NavigationGroup[] = [];

  for (const item of links) {
    const label = item[3];

    if (label) {
      groups.push({
        label,
        items: [item],
      });
    } else if (groups.length) {
      groups[groups.length - 1].items.push(item);
    } else {
      groups.push({
        label: null,
        items: [item],
      });
    }
  }

  return groups;
}

function matchesRoute(pathname: string, destination: string): boolean {
  if (destination === "/") {
    return pathname === "/";
  }

  return pathname === destination || pathname.startsWith(`${destination}/`);
}

function currentDestination(
  pathname: string,
  links: NavigationItem[],
): string | undefined {
  return links
    .filter(([to]) => matchesRoute(pathname, to))
    .sort((a, b) => b[0].length - a[0].length)[0]?.[0];
}

export default function StaffNavigation({
  links,
  username,
  logout,
  sidebarExpanded,
  toggleSidebar,
}: {
  links: NavigationItem[];
  username: string;
  logout: () => void;
  sidebarExpanded: boolean;
  toggleSidebar: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [desktopCollapsed, setDesktopCollapsed] = useState(false);

  const sidebar = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  const { pathname } = useLocation();
  const { theme, toggleTheme } = useTheme();
  const previous = useRef(pathname);

  const groups = organizeLinks(links);
  const activeDestination = currentDestination(pathname, links);

  const activeGroup = groups.find((group) =>
    group.items.some(([to]) => to === activeDestination),
  )?.label;

  const [expanded, setExpanded] = useState<string[]>(() =>
    activeGroup ? [activeGroup] : [],
  );

  useEffect(() => {
    if (!activeGroup) return;

    setExpanded((current) =>
      current.includes(activeGroup) ? current : [...current, activeGroup],
    );
  }, [activeGroup, pathname]);

  function toggleGroup(label: string) {
    setExpanded((current) =>
      current.includes(label)
        ? current.filter((item) => item !== label)
        : [...current, label],
    );
  }

  const select = (event: MouseEvent<HTMLAnchorElement>) => {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }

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
      ) {
        setOpen(false);
      }
    };

    document.addEventListener("keydown", escape);
    document.addEventListener("pointerdown", outside);

    return () => {
      document.removeEventListener("keydown", escape);
      document.removeEventListener("pointerdown", outside);
    };
  }, [open]);

  function renderLink(item: NavigationItem) {
    const [to, label] = item;
    const active = activeDestination === to;

    return (
      <Link
        key={to}
        to={to}
        title={label}
        onClick={select}
        aria-current={active ? "page" : undefined}
        className={`staff-nav-link${active ? " is-current" : ""}`}
      >
        <span>{label}</span>
      </Link>
    );
  }

  return (
    <aside
      ref={sidebar}
      className={[
        "categorized-sidebar",
        open ? "menu-open" : "",
        desktopCollapsed ? "desktop-collapsed" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      aria-label="Workspace navigation"
    >
      <Link className="brand" to="/" onClick={select}>
        <BarangayLogo size={44} />

        <span className="brand-copy">
          <strong>Payahan</strong>
          <span>Barangay Information System</span>
        </span>
      </Link>

      <button
        className="sidebar-expand"
        type="button"
        onClick={toggleSidebar}
        aria-label={`${sidebarExpanded ? "Collapse" : "Expand"} sidebar`}
        aria-expanded={sidebarExpanded}
      >
        {sidebarExpanded ? (
          <ChevronLeft size={17} aria-hidden="true" />
        ) : (
          <ChevronRight size={17} aria-hidden="true" />
        )}
      </button>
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

      <button
        type="button"
        className="desktop-navigation-toggle"
        aria-expanded={!desktopCollapsed}
        aria-controls="staff-navigation"
        aria-label={desktopCollapsed ? "Show navigation" : "Hide navigation"}
        title={desktopCollapsed ? "Show navigation" : "Hide navigation"}
        onClick={() => setDesktopCollapsed((value) => !value)}
      >
        {desktopCollapsed ? (
          <ChevronRight size={20} aria-hidden="true" />
        ) : (
          <span>Hide navigation</span>
        )}
      </button>

      <nav id="staff-navigation" aria-label="Main navigation">
        <p className="staff-nav-caption">Workspace</p>

        {groups.map((group, index) => {
          const label = group.label;

          if (!label) {
            return (
              <div className="staff-nav-standalone" key={`standalone-${index}`}>
                {group.items.map(renderLink)}
              </div>
            );
          }

          const isExpanded = expanded.includes(label);

          const isActive = activeGroup === label;

          const panelId = `staff-nav-group-${index}`;

          return (
            <section
              key={label}
              className={["staff-nav-group", isActive ? "contains-current" : ""]
                .filter(Boolean)
                .join(" ")}
            >
              <button
                type="button"
                className="staff-nav-group-toggle"
                aria-expanded={isExpanded}
                aria-controls={panelId}
                onClick={() => toggleGroup(label)}
              >
                <span>{label}</span>

                {isExpanded ? (
                  <ChevronDown size={15} aria-hidden="true" />
                ) : (
                  <ChevronRight size={15} aria-hidden="true" />
                )}
              </button>

              <div
                id={panelId}
                className="staff-nav-group-links"
                hidden={!isExpanded}
              >
                {group.items.map(renderLink)}
              </div>
            </section>
          );
        })}
      </nav>
      <p className="sidebar-note">
        STAFF WORKSPACE
        <br />
        Community. Records. Service.
      </p>
      <div className="sidebar-bottom">
        <button
          className="theme-toggle"
          type="button"
          onClick={toggleTheme}
          aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
          title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
        >
          {theme === "dark" ? (
            <Sun size={18} aria-hidden="true" />
          ) : (
            <Moon size={18} aria-hidden="true" />
          )}
          <span>Appearance</span>
        </button>
        <div className="sidebar-profile" title={username}>
          <span className="avatar" aria-hidden="true">
            {username.slice(0, 1).toUpperCase()}
          </span>
          <span className="sidebar-profile-name">{username}</span>
        </div>
        <button className="sidebar-signout" type="button" onClick={logout}>
          <LogOut size={17} aria-hidden="true" />
          <span>Sign out</span>
        </button>
      </div>
    </aside>
  );
}

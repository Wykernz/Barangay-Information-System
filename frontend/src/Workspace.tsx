import { useLocation } from "react-router-dom";
import { supportsServerResidentCategory } from "./features/profiling/categoryFilter";
import { lazy, Suspense, useState, type ReactNode } from "react";
import {
  Activity,
  CalendarClock,
  ChartNoAxesCombined,
  ClipboardList,
  Database,
  FileLock2,
  HeartHandshake,
  HeartPulse,
  House,
  LayoutDashboard,
  MapPinned,
  Settings2,
  Users,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import { Link, Route, Routes, useParams } from "react-router-dom";
import {
  HousingUnitDetail,
  HousingUnitDirectory,
} from "./features/housing/HousingRegistry";
import ActivityLog from "./features/audit/ActivityLog";
import FamilyRegistry from "./features/profiling/FamilyRegistry";
import { DemoProvider } from "./demo/store";
import { catalog } from "./demo/catalog";
import RecordPage from "./components/RecordPage";
import ModuleReadiness from "./components/ModuleReadiness";
import SocialAssistancePage from "./features/assistance/SocialAssistancePage";
import SurveysPage from "./features/surveys/SurveysPage";
import {
  PrintableFormDetail,
  PrintableFormDirectory,
} from "./features/forms/PrintableForms";
import Dashboard from "./pages/Dashboard";
import Reports from "./pages/Reports";
import WorkspaceSettings from "./pages/WorkspaceSettings";
import HealthWorkspace from "./HealthWorkspace";
import StaffNavigation from "./components/StaffNavigation";
import FieldWorkspace, { LocationSync } from "./features/field/FieldWorkspace";
import AppointmentsPage from "./features/appointments/AppointmentsPage";
import CasesPage from "./features/cases/CasesPage";
import MigrationPage from "./features/migration/MigrationPage";
import "./styles/workspace.css";
import {
  ProfilingProvider,
  ProfilingPage,
} from "./features/profiling/Profiling";

const MapPage = lazy(() => import("./pages/MapPage"));
const PropertyExplorer = lazy(() => import("./features/gis/PropertyExplorer"));

function GisRoute({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<p role="status">Loading map...</p>}>
      {children}
    </Suspense>
  );
}

function HouseholdProfileRoute({ module }: { module: string }) {
  const { id } = useParams();
  if (module === "housing" && id && /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(id)) {
    return <HousingUnitDetail />;
  }
  if (module === "housing" && !id) return <HousingUnitDirectory />;
  if (module === "residents")
    return <ProfilingPage module={module} databaseOnly />;
  return <ProfilingPage module={module} />;
}

function Audit() {
  return <ActivityLog />;
}
export default function Workspace({
  username,
  logout,
  logoutError,
}: {
  username: string;
  logout: () => void;
  logoutError: string;
}) {
  const [sidebarExpanded, setSidebarExpanded] = useState(false);
  const { pathname, search } = useLocation();
  const route = pathname.replace(/\/+$/, "");
  const query = new URLSearchParams(search);

  const optimizedResidentDirectory =
    route === "/residents" &&
    supportsServerResidentCategory(query.get("category") ?? "") &&
    !query.has("household") &&
    !query.has("family");

  // GIS routes retrieve their own geographic and contextual records.
  const independentGisRoute = route === "/gis" || route === "/gis/properties";

  // Preserve complete collections for relationship workflows
  // and unsupported demographic categories.
  const requiresResidentCollection =
    !optimizedResidentDirectory &&
    !independentGisRoute &&
    !["/settings", "/audit"].includes(route);

  const requiresHouseholdCollection = !independentGisRoute;
  const links: [string, string, LucideIcon, string?][] = [
    ["/", "Overview", LayoutDashboard],

    ["/residents", "Residents", Users, "Community Records & Profiling"],
    ["/households", "Households", UsersRound],
    ["/families", "Families", UsersRound],
    ["/housing", "Housing units", House],
    ["/surveys", "Surveys & utilities", ClipboardList],
    ["/forms", "Barangay forms", ClipboardList, "Forms"],

    ["/gis/properties", "Property map", MapPinned, "GIS & Mapping"],
    ["/gis", "Household map", MapPinned],

    ["/field", "Field workspace", ClipboardList, "Field Operations"],
    ["/field/map", "Field map", MapPinned],
    ["/field/sync", "Location sync", ClipboardList],

    ["/health", "Health", HeartPulse, "Programs & Services"],
    ["/social-assistance", "Social assistance", HeartHandshake],
    ["/appointments", "Appointments", CalendarClock],
    ["/cases", "Complaints & cases", FileLock2],

    ["/reports", "Reports", ChartNoAxesCombined, "Reports & Analytics"],

    ["/audit", "Activity log", Activity, "Administration"],
    ["/migration", "Data migration", Database],
    ["/settings", "Settings", Settings2],
  ];
  return (
    <DemoProvider
      emptyProfiling
      persistResidents
      persistHouseholds
      loadResidentCollection={requiresResidentCollection}
      loadHouseholdCollection={requiresHouseholdCollection}
    >
      <ProfilingProvider empty persist>
        <div
          className={`workspace staff-shell${sidebarExpanded ? " sidebar-expanded" : ""}`}
        >
          <a href="#main-content" className="skip-link">
            Skip to main content
          </a>
          <StaffNavigation
            links={links}
            username={username}
            logout={logout}
            sidebarExpanded={sidebarExpanded}
            toggleSidebar={() => setSidebarExpanded((value) => !value)}
          />
          <div className="main-column">
            <header>
              <div className="office-heading">
                <strong>Payahan</strong>
                <span>Barangay Information System</span>
              </div>
            </header>
            <main id="main-content" className="content" tabIndex={-1}>
              {logoutError && (
                <p role="alert" className="error">
                  {logoutError}
                </p>
              )}
              <div className="demo-banner">
                <strong>
                  <span className="preview-dot" aria-hidden="true" />
                  Data source
                </strong>
                <span>
                  Registries and overview totals use saved server records. Field
                  captures remain on this device until you explicitly review and
                  upload them.
                </span>
              </div>
              <Routes>
                <Route path="/" element={<Dashboard />} />
                <Route path="/surveys" element={<SurveysPage />} />
                <Route path="/field" element={<FieldWorkspace />} />
                <Route path="/appointments" element={<AppointmentsPage />} />
                <Route path="/cases" element={<CasesPage />} />
                <Route path="/migration" element={<MigrationPage />} />
                <Route
                  path="/field/sync"
                  element={
                    <main className="field-workspace">
                      <h1>Location sync</h1>
                      <LocationSync />
                    </main>
                  }
                />
                {["residents", "households", "housing"].map((key) => (
                  <Route
                    key={key}
                    path={`/${key}/*`}
                    element={
                      <Routes>
                        <Route
                          index
                          element={
                            <HouseholdProfileRoute
                              key={`${key}-list`}
                              module={key}
                            />
                          }
                        />
                        <Route
                          path=":id"
                          element={
                            <HouseholdProfileRoute
                              key={`${key}-detail`}
                              module={key}
                            />
                          }
                        />
                      </Routes>
                    }
                  />
                ))}
                {Object.keys(catalog)
                  .filter(
                    (key) =>
                      ![
                        "residents",
                        "households",
                        "housing",
                        "surveys",
                        "appointments",
                        "cases",
                        "services",
                        "users",
                      ].includes(key),
                  )
                  .map((key) => (
                    <Route
                      key={key}
                      path={`/${key}`}
                      element={<RecordPage key={key} module={key} />}
                    />
                  ))}
                <Route
                  path="/gis"
                  element={
                    <GisRoute>
                      <MapPage />
                    </GisRoute>
                  }
                />
                <Route
                  path="/gis/properties"
                  element={
                    <GisRoute>
                      <PropertyExplorer />
                    </GisRoute>
                  }
                />
                <Route path="/health" element={<HealthWorkspace />} />
                <Route path="/families" element={<FamilyRegistry />} />
                <Route
                  path="/social-assistance"
                  element={<SocialAssistancePage />}
                />
                <Route path="/forms" element={<PrintableFormDirectory />} />
                <Route path="/forms/:id" element={<PrintableFormDetail />} />
                <Route path="/reports" element={<Reports />} />
                <Route path="/audit" element={<Audit />} />
                <Route path="/settings" element={<WorkspaceSettings />} />
                <Route
                  path="*"
                  element={
                    <section className="empty-state">
                      <h1>Page not found</h1>
                      <Link to="/">Return to overview</Link>
                    </section>
                  }
                />
              </Routes>
            </main>
            <footer className="workspace-footer">
              Payahan · Staff workspace{" "}
              <details className="system-status">
                <summary>Records &amp; offline availability</summary>
                <p>
                  Server records require staff access. Prepared offline copies
                  are encrypted, PIN protected and time limited. Location
                  uploads require your explicit review in Location sync.
                </p>
              </details>
            </footer>
          </div>
        </div>
      </ProfilingProvider>
    </DemoProvider>
  );
}

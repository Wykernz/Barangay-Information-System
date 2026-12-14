import { lazy, Suspense, type ReactNode } from "react";
import {
  Activity,
  ChartNoAxesCombined,
  ClipboardList,
  HeartHandshake,
  HeartPulse,
  House,
  LayoutDashboard,
  LogOut,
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
  const links: [string, string, LucideIcon, string?][] = [
    ["/", "Overview", LayoutDashboard],

    ["/residents", "Residents", Users, "Community Records & Profiling"],
    ["/households", "Households", UsersRound],
    ["/families", "Families", UsersRound],
    ["/housing", "Housing units", House],

    ["/forms", "Barangay forms", ClipboardList, "Forms"],

    ["/gis/properties", "Property map", MapPinned, "GIS & Mapping"],
    ["/gis", "Household map", MapPinned],

    ["/field", "Field workspace", ClipboardList, "Field Operations"],
    ["/field/map", "Field map", MapPinned],
    ["/field/sync", "Location sync", ClipboardList],

    ["/health", "Health", HeartPulse, "Programs & Services"],
    ["/social-assistance", "Social assistance", HeartHandshake],

    ["/reports", "Reports", ChartNoAxesCombined, "Reports & Analytics"],

    ["/audit", "Activity log", Activity, "Administration"],
    ["/settings", "Settings", Settings2],
  ];
  return (
    <DemoProvider emptyProfiling persistResidents persistHouseholds>
      <ProfilingProvider empty persist>
        <div className="workspace staff-shell">
          <a href="#main-content" className="skip-link">
            Skip to main content
          </a>
          <StaffNavigation links={links} />
          <div className="main-column">
            <header>
              <div className="office-heading">
                <strong>Barangay Information Management System</strong>
                <span>Administration office</span>
              </div>
              <div className="account-menu">
                <span className="avatar" aria-hidden="true">
                  {username.slice(0, 1).toUpperCase()}
                </span>
                <span className="account-name">
                  {username}
                  <small>Staff account</small>
                </span>
                <button className="secondary" onClick={logout}>
                  <LogOut size={16} aria-hidden="true" />
                  Sign out
                </button>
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
                {/* Surveys are deferred. Keep their fixtures/contracts, but expose no route. */}
                <Route path="/" element={<Dashboard />} />
                <Route path="/field" element={<FieldWorkspace />} />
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
                  element={<ModuleReadiness module="social-assistance" />}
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
              BIMS · Staff workspace{" "}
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

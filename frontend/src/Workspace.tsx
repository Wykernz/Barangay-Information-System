import { lazy, Suspense, useState, type ReactNode } from "react";
import {
  Activity,
  ChartNoAxesCombined,
  ClipboardList,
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
import { DemoProvider, useDemo } from "./demo/store";
import { catalog } from "./demo/catalog";
import StaffNavigation from "./components/StaffNavigation";
import "./styles/workspace.css";
import { ProfilingProvider } from "./features/profiling/Profiling";

const HousingUnitDetail = lazy(() =>
  import("./features/housing/HousingRegistry").then((m) => ({
    default: m.HousingUnitDetail,
  })),
);
const HousingUnitDirectory = lazy(() =>
  import("./features/housing/HousingRegistry").then((m) => ({
    default: m.HousingUnitDirectory,
  })),
);
const ActivityLog = lazy(() => import("./features/audit/ActivityLog"));
const FamilyRegistry = lazy(
  () => import("./features/profiling/FamilyRegistry"),
);
const RecordPage = lazy(() => import("./components/RecordPage"));
const ModuleReadiness = lazy(() => import("./components/ModuleReadiness"));
const PrintableFormDetail = lazy(() =>
  import("./features/forms/PrintableForms").then((m) => ({
    default: m.PrintableFormDetail,
  })),
);
const PrintableFormDirectory = lazy(() =>
  import("./features/forms/PrintableForms").then((m) => ({
    default: m.PrintableFormDirectory,
  })),
);
const Dashboard = lazy(() => import("./pages/Dashboard"));
const Reports = lazy(() => import("./pages/Reports"));
const HealthWorkspace = lazy(() => import("./HealthWorkspace"));
const FieldWorkspace = lazy(() => import("./features/field/FieldWorkspace"));
const LocationSync = lazy(() =>
  import("./features/field/FieldWorkspace").then((m) => ({
    default: m.LocationSync,
  })),
);
const ProfilingPage = lazy(() =>
  import("./features/profiling/Profiling").then((m) => ({
    default: m.ProfilingPage,
  })),
);
const MapPage = lazy(() => import("./pages/MapPage"));
const PropertyExplorer = lazy(() => import("./features/gis/PropertyExplorer"));

function RouteFallback({ label = "Loading module…" }: { label?: string }) {
  return (
    <div className="route-loading" role="status" aria-live="polite">
      <span className="route-loading-spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

function GisRoute({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<RouteFallback label="Loading map…" />}>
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
function Settings() {
  const { reset } = useDemo();
  const [confirm, setConfirm] = useState(false);
  const [notice, setNotice] = useState("");
  return (
    <>
      <p className="eyebrow">WORKSPACE</p>
      <h1>Settings</h1>
      <section className="panel">
        <h2>Workspace data</h2>
        <p>
          Current sample-data changes reset on reload or sign-out. Do not enter
          real personal information.
        </p>
        {notice && <p role="status">{notice}</p>}
        {confirm ? (
          <div>
            <p>Discard all changes to presentation sample records?</p>
            <button
              onClick={() => {
                reset();
                setConfirm(false);
                setNotice("Presentation sample records restored.");
              }}
            >
              Confirm reset
            </button>
            <button className="secondary" onClick={() => setConfirm(false)}>
              Keep changes
            </button>
          </div>
        ) : (
          <button className="secondary" onClick={() => setConfirm(true)}>
            Restore sample records
          </button>
        )}
      </section>
      <section className="panel">
        <h2>Account security</h2>
        <p>
          Contact your system administrator for password changes and access
          assignments. Sensitive permissions will be enforced by each module’s
          server API.
        </p>
      </section>
    </>
  );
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
  const links: [string, string, LucideIcon, string?][] = [
    ["/", "Overview", LayoutDashboard, "WORKSPACE"],
    ["/field", "Field workspace", ClipboardList],
    ["/field/sync", "Location sync", ClipboardList],
    ["/health", "Health", HeartPulse],
    ["/residents", "Residents", Users, "COMMUNITY RECORDS"],
    ["/households", "Households", UsersRound],
    ["/families", "Families", UsersRound],
    ["/housing", "Housing units", House],
    ["/gis", "Housing map", MapPinned],
    [
      "/social-assistance",
      "Social assistance",
      HeartHandshake,
      "PROGRAMS & SERVICES",
    ],
    ["/forms", "Barangay forms", ClipboardList],
    ["/reports", "Reports", ChartNoAxesCombined, "MANAGEMENT"],
    ["/audit", "Activity log", Activity],
    ["/settings", "Settings", Settings2],
  ];
  return (
    <DemoProvider emptyProfiling persistResidents persistHouseholds>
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
                  Overview totals come from the database. Some profiling views
                  still include labeled session samples; map locations are saved
                  separately.
                </span>
              </div>
              <Suspense fallback={<RouteFallback />}>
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
                  <Route path="/settings" element={<Settings />} />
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
              </Suspense>
            </main>
            <footer className="workspace-footer">
              Payahan · Staff workspace{" "}
              <details className="system-status">
                <summary>Sample records · System information</summary>
                <p>
                  Staff login and database household map locations are connected
                  to the server. Sample profiling records use browser memory and
                  reset on reload or sign-out.
                </p>
              </details>
            </footer>
          </div>
        </div>
      </ProfilingProvider>
    </DemoProvider>
  );
}

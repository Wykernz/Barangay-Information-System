import { lazy, Suspense, useState, type ReactNode } from "react";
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
import { DemoProvider, useDemo } from "./demo/store";
import { catalog } from "./demo/catalog";
import RecordPage from "./components/RecordPage";
import ModuleReadiness from "./components/ModuleReadiness";
import {
  PrintableFormDetail,
  PrintableFormDirectory,
} from "./features/forms/PrintableForms";
import Dashboard from "./pages/Dashboard";
import Reports from "./pages/Reports";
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
  const links: [string, string, LucideIcon, string?][] = [
    ["/", "Overview", LayoutDashboard, "WORKSPACE"],
    ["/field", "Field workspace", ClipboardList],
    ["/field/map", "Field map", MapPinned],
    ["/field/sync", "Location sync", ClipboardList],
    ["/health", "Health", HeartPulse],
    ["/residents", "Residents", Users, "COMMUNITY RECORDS"],
    ["/households", "Households", UsersRound],
    ["/families", "Families", UsersRound],
    ["/housing", "Housing units", House],
    ["/gis/properties", "Housing map", MapPinned],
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
                  Overview totals come from the database. Some profiling views
                  still include labeled session samples; map locations are saved
                  separately.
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
            </main>
            <footer className="workspace-footer">
              BIMS · Staff workspace{" "}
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

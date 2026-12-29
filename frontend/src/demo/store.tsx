import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  loadResidents,
  persistResident,
} from "../features/profiling/residentApi";
import {
  loadHouseholds,
  loadHousingUnits,
  persistHousehold,
} from "../features/profiling/householdApi";
import { catalog, type RecordRow } from "./catalog";
import {
  prototypeResidents,
  prototypeHouseholds,
  prototypeUnits,
} from "../features/profiling/fixtures";

type Change = { id: string; time: string; description: string };
type Store = {
  records: Record<string, RecordRow[]>;
  history: Change[];
  save: (module: string, row: RecordRow) => void;
  reset: () => void;
  saveResident?: typeof persistResident;
  residentLoadError: string;
  saveHousehold?: typeof persistHousehold;
  householdLoadError: string;
  residentLoading: boolean;
  householdLoading: boolean;
  residentDirectoryRevision: number;
  refreshResidents: () => void;
  refreshHouseholds: () => void;
};
const Context = createContext<Store | null>(null);
const initial = () =>
  Object.fromEntries(
    Object.entries(catalog).map(([key, module]) => [
      key,
      module.rows.map((row) => ({ ...row })),
    ]),
  );

/** Session-memory demo state: never persists sensitive form input in browser storage. */
export function DemoProvider({
  children,
  profilingFixtures = false,
  persistResidents = false,
  loadResidentCollection = true,
  persistHouseholds = false,
  loadHouseholdCollection = true,
  emptyProfiling = false,
}: {
  children: ReactNode;
  profilingFixtures?: boolean;
  persistResidents?: boolean;
  loadResidentCollection?: boolean;
  persistHouseholds?: boolean;
  loadHouseholdCollection?: boolean;
  emptyProfiling?: boolean;
}) {
  const seeded = () =>
    emptyProfiling
      ? {
          ...initial(),
          residents: [],
          households: [],
          housing: [],
        }
      : profilingFixtures
        ? {
            ...initial(),
            residents: prototypeResidents.map((row) => ({ ...row })),
            households: prototypeHouseholds.map((row) => ({ ...row })),
            housing: prototypeUnits.map((row) => ({ ...row })),
          }
        : initial();
  const [records, setRecords] = useState(seeded);
  const [history, setHistory] = useState<Change[]>([]);
  const [residentLoadError, setResidentLoadError] = useState("");
  const [householdLoadError, setHouseholdLoadError] = useState("");
  const residentCollectionEnabled =
    persistResidents && loadResidentCollection;

  const [residentLoading, setResidentLoading] =
    useState(residentCollectionEnabled);
  const householdCollectionEnabled =
    persistHouseholds && loadHouseholdCollection;

  const [householdLoading, setHouseholdLoading] =
    useState(householdCollectionEnabled);
  const [residentRefresh, setResidentRefresh] = useState(0);
  const [completedResidentRefresh, setCompletedResidentRefresh] =
    useState<number | null>(null);

  const residentCollectionPending =
    residentCollectionEnabled &&
    (residentLoading ||
      completedResidentRefresh !== residentRefresh);
  const [residentDirectoryRevision, setResidentDirectoryRevision] =
    useState(0);
  const [householdRefresh, setHouseholdRefresh] = useState(0);
  const [completedHouseholdRefresh, setCompletedHouseholdRefresh] =
    useState<number | null>(null);

  const householdCollectionPending =
    householdCollectionEnabled &&
    (householdLoading ||
      completedHouseholdRefresh !== householdRefresh);
  const residentWriteVersion = useRef(0);
  const residentWrites = useRef(new Map<string, number>());
  useEffect(() => {
    if (!residentCollectionEnabled) {
      setCompletedResidentRefresh(null);
      setResidentLoading(false);
      setResidentLoadError("");
      return;
    }

    const controller = new AbortController();
    const startedAt = residentWriteVersion.current;
    setResidentLoading(true);
    setResidentLoadError("");
    loadResidents(controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted)
          setRecords((current) => {
            // Keep server-confirmed writes made after this directory request began.
            // A subsequent explicit refresh still replaces older cached records.
            const newer = current.residents.filter(
              (row) => (residentWrites.current.get(row.id) ?? 0) > startedAt,
            );
            const newerIds = new Set(newer.map((row) => row.id));
            return {
              ...current,
              residents: [
                ...current.residents.filter(
                  (row) => row._storage !== "database" && !newerIds.has(row.id),
                ),
                ...rows.filter((row) => !newerIds.has(row.id)),
                ...newer,
              ],
            };
          });
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setRecords((current) => ({
            ...current,
            residents: current.residents.filter(
              (row) => row._storage !== "database",
            ),
          }));
          setResidentLoadError(
            "Database residents could not be loaded. Check your connection and staff permissions, then refresh records to retry.",
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setCompletedResidentRefresh(residentRefresh);
          setResidentLoading(false);
        }
      });
    return () => controller.abort();
  }, [residentCollectionEnabled, residentRefresh]);
  useEffect(() => {
    if (!householdCollectionEnabled) {
      setCompletedHouseholdRefresh(null);
      setHouseholdLoading(false);
      setHouseholdLoadError("");
      return;
    }

    const controller = new AbortController();
    setHouseholdLoading(true);
    setHouseholdLoadError("");
    Promise.all([
      loadHouseholds(controller.signal),
      loadHousingUnits(controller.signal).catch(() => [] as RecordRow[]),
    ])
      .then(([householdRows, housingRows]) => {
        if (!controller.signal.aborted)
          setRecords((current) => ({
            ...current,
            households: [
              ...current.households.filter(
                (row) => row._storage !== "database",
              ),
              ...householdRows,
            ],
            housing: [
              ...current.housing.filter((row) => row._storage !== "database"),
              ...housingRows,
            ],
          }));
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setRecords((current) => ({
            ...current,
            households: current.households.filter(
              (row) => row._storage !== "database",
            ),
          }));
          setHouseholdLoadError(
            "Database households could not be loaded. Check your connection and staff permissions, then refresh records to retry.",
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setCompletedHouseholdRefresh(householdRefresh);
          setHouseholdLoading(false);
        }
      });
    return () => controller.abort();
  }, [householdCollectionEnabled, householdRefresh]);
  function save(module: string, row: RecordRow) {
    if (module === "residents") {
      residentWrites.current.set(row.id, ++residentWriteVersion.current);
      setResidentDirectoryRevision((value) => value + 1);
    }
    setRecords((current) => ({
      ...current,
      [module]: current[module].some((item) => item.id === row.id)
        ? current[module].map((item) => (item.id === row.id ? row : item))
        : [...current[module], row],
    }));
    setHistory((current) => [
      {
        id: crypto.randomUUID(),
        time: new Date().toISOString(),
        description: `Saved ${catalog[module].singular} ${row.id}`,
      },
      ...current,
    ]);
  }
  return (
    <Context.Provider
      value={{
        records,
        history,
        save,
        saveResident: persistResidents ? persistResident : undefined,
        residentLoadError: residentCollectionPending
          ? ""
          : residentLoadError,
        saveHousehold: persistHouseholds ? persistHousehold : undefined,
        householdLoadError:
          householdCollectionEnabled && !householdCollectionPending
            ? householdLoadError
            : "",
        residentLoading: residentCollectionPending,
        householdLoading: householdCollectionPending,
        residentDirectoryRevision,
        refreshResidents: () => {
          if (residentCollectionEnabled) {
            setResidentRefresh((value) => value + 1);
          }
          setResidentDirectoryRevision((value) => value + 1);
        },
        refreshHouseholds: () => setHouseholdRefresh((value) => value + 1),
        reset: () => {
          setRecords((current) => ({
            ...seeded(),
            residents: persistResidents
              ? [
                  ...seeded().residents,
                  ...current.residents.filter(
                    (row) => row._storage === "database",
                  ),
                ]
              : seeded().residents,
            households: persistHouseholds
              ? [
                  ...seeded().households,
                  ...current.households.filter(
                    (row) => row._storage === "database",
                  ),
                ]
              : seeded().households,
          }));
          setHistory([]);
        },
      }}
    >
      {children}
    </Context.Provider>
  );
}
export function useDemo() {
  const context = useContext(Context);
  if (!context) throw new Error("DemoProvider is required");
  return context;
}

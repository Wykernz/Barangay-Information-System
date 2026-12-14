// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DemoProvider, useDemo } from "./store";
import { loadResidents } from "../features/profiling/residentApi";
import {
  loadHouseholds,
  loadHousingUnits,
} from "../features/profiling/householdApi";
import type { RecordRow } from "./catalog";

vi.mock("../features/profiling/residentApi", () => ({
  loadResidents: vi.fn(),
  persistResident: vi.fn(),
}));
vi.mock("../features/profiling/householdApi", () => ({
  loadHouseholds: vi.fn(),
  loadHousingUnits: vi.fn(),
  persistHousehold: vi.fn(),
}));
afterEach(cleanup);
const row = (id: string, name: string): RecordRow => ({
  id,
  name,
  _storage: "database",
});
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(loadResidents).mockResolvedValue([
    row("r1", "Synthetic person original"),
  ]);
  vi.mocked(loadHouseholds).mockResolvedValue([
    row("h1", "Synthetic household original"),
  ]);
  vi.mocked(loadHousingUnits).mockResolvedValue([]);
});
function Probe() {
  const data = useDemo();
  return (
    <>
      <p>
        {data.residentLoading || data.householdLoading
          ? "Loading registry"
          : "Registry loaded"}
      </p>
      {data.records.residents.map((person) => (
        <p key={person.id}>{person.name}</p>
      ))}
      {data.records.households.map((household) => (
        <p key={household.id}>{household.name}</p>
      ))}
      {data.residentLoadError && <p role="alert">{data.residentLoadError}</p>}
      {data.householdLoadError && <p role="alert">{data.householdLoadError}</p>}
      <button onClick={data.refreshResidents}>Refresh residents</button>
      <button
        onClick={() =>
          data.save("residents", row("r2", "Synthetic confirmed person"))
        }
      >
        Save confirmed resident
      </button>
      <button
        onClick={() =>
          data.save("residents", row("r1", "Synthetic confirmed edit"))
        }
      >
        Save confirmed edit
      </button>
      <button onClick={data.refreshHouseholds}>Refresh households</button>
    </>
  );
}
function page() {
  return render(
    <DemoProvider emptyProfiling persistResidents persistHouseholds>
      <Probe />
    </DemoProvider>,
  );
}

test("resident refresh replaces stale server rows with edits and newly created persons", async () => {
  page();
  await screen.findByText("Registry loaded");
  vi.mocked(loadResidents).mockResolvedValue([
    row("r1", "Synthetic person corrected"),
    row("r2", "Synthetic new person"),
  ]);
  fireEvent.click(screen.getByText("Refresh residents"));
  await screen.findByText("Synthetic person corrected");
  expect(screen.getByText("Synthetic new person")).toBeTruthy();
  expect(screen.queryByText("Synthetic person original")).toBeNull();
});

test("household refresh replaces old labels and loads staff-created households", async () => {
  page();
  await screen.findByText("Registry loaded");
  vi.mocked(loadHouseholds).mockResolvedValue([
    row("h1", "Synthetic household corrected"),
    row("h2", "Synthetic added household"),
  ]);
  fireEvent.click(screen.getByText("Refresh households"));
  await screen.findByText("Synthetic household corrected");
  expect(screen.getByText("Synthetic added household")).toBeTruthy();
  expect(screen.queryByText("Synthetic household original")).toBeNull();
});

test.each([
  ["Save confirmed resident", "Synthetic confirmed person"],
  ["Save confirmed edit", "Synthetic confirmed edit"],
])(
  "a directory response started before %s cannot overwrite its confirmed write",
  async (button, name) => {
    let finish!: (rows: RecordRow[]) => void;
    vi.mocked(loadResidents).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    page();
    fireEvent.click(screen.getByText(button));
    expect(screen.getByText(name)).toBeTruthy();
    await act(async () => finish([row("r1", "Synthetic person original")]));
    expect(screen.getByText(name)).toBeTruthy();
    expect(loadResidents).toHaveBeenCalledTimes(1);
    // A later explicit refresh remains authoritative, rather than retaining stale rows forever.
    fireEvent.click(screen.getByText("Refresh residents"));
    await screen.findByText("Registry loaded");
    expect(screen.queryByText(name)).toBeNull();
  },
);

test("failed refresh hides stale resident data and a subsequent refresh recovers", async () => {
  page();
  await screen.findByText("Registry loaded");
  vi.mocked(loadResidents).mockRejectedValueOnce(
    new Error("synthetic access denial"),
  );
  fireEvent.click(screen.getByText("Refresh residents"));
  await screen.findByRole("alert");
  expect(screen.queryByText("Synthetic person original")).toBeNull();
  fireEvent.click(screen.getByText("Refresh residents"));
  await screen.findByText("Synthetic person original");
  expect(screen.queryByRole("alert")).toBeNull();
});

test("household load failure is distinct from an empty authorized list", async () => {
  vi.mocked(loadHouseholds).mockRejectedValueOnce(
    new Error("synthetic service failure"),
  );
  page();
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(screen.queryByText("Synthetic household original")).toBeNull();
  fireEvent.click(screen.getByText("Refresh households"));
  expect(await screen.findByText("Synthetic household original")).toBeTruthy();
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
});

test("leaving the workspace aborts registry loads and ignores late responses", async () => {
  let resolve!: (rows: RecordRow[]) => void;
  vi.mocked(loadResidents).mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const view = page();
  expect(screen.getByText("Loading registry")).toBeTruthy();
  const signal = vi.mocked(loadResidents).mock.calls[0][0];
  view.unmount();
  expect(signal.aborted).toBe(true);
  await act(async () => resolve([row("late", "Synthetic late response")]));
  expect(screen.queryByText("Synthetic late response")).toBeNull();
});

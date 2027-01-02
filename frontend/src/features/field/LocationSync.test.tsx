// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { getSession } from "../../api";
import { AxiosError } from "axios";
import { checkServer } from "../../pwa/connection";
import {
  uploadLocationCommand,
  prepareLocationCommand,
} from "../../pwa/locationCommand";
import {
  offlineSnapshotInfo,
  removeQueuedLocation,
  unlockOfflineSnapshot,
} from "../../pwa/offlineVault";
import { LocationSync } from "./FieldWorkspace";

vi.mock("../../api", () => ({ api: { get: vi.fn() }, getSession: vi.fn() }));
vi.mock("../../pwa/connection", async () => {
  const checkServer = vi.fn();
  return {
    checkServer,
    checkServerStatus: async (signal: AbortSignal) => ({
      connection: await checkServer(signal),
      rateLimited: false,
      retryAfter: null,
    }),
  };
});
vi.mock("../../pwa/OfflineRecords", () => ({ OfflinePreparation: () => null }));
vi.mock("../../pwa/locationCommand", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("../../pwa/locationCommand")>();
  return { ...original, uploadLocationCommand: vi.fn() };
});
vi.mock("../../pwa/offlineVault", async () => ({
  ...(await vi.importActual<typeof import("../../pwa/offlineVault")>(
    "../../pwa/offlineVault",
  )),
  offlineSnapshotInfo: vi.fn(),
  removeQueuedLocation: vi.fn(),
  unlockOfflineSnapshot: vi.fn(),
}));
vi.mock("../gis/properties", () => ({
  loadCurrentPropertyLocation: vi.fn(),
  propertyMapUrl: (id: string) => `/gis/properties?property=${id}`,
  revisionCoordinates: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  Reflect.deleteProperty(document, "hidden");
});

test.each(["leave tab", "lock workspace", "lose connection"])(
  "%s aborts a manual upload and retains the encrypted operation",
  async (action) => {
    const command = prepareLocationCommand({
      operationId: "00000000-0000-4000-8000-000000000001",
      housingUnit: "00000000-0000-4000-8000-000000000002",
      expectedLocation: null,
      longitude: 124,
      latitude: 12,
      source: "Synthetic tab upload",
      collectionMethod: "Staff coordinate entry",
      accuracy: "",
      queuedAt: "2026-12-08T00:00:00Z",
    });
    vi.mocked(checkServer).mockResolvedValue("reachable");
    vi.mocked(getSession).mockResolvedValue({
      managed: false,
      display_name: "synthetic-staff",
      health_only: false,
      role: null,
      authorization_revision: null,
      password_change_required: false,
      username: "synthetic-staff",
    });
    vi.mocked(offlineSnapshotInfo).mockResolvedValue({
      owner: "synthetic-staff",
      expiresAt: Date.now() + 60000,
    });
    vi.mocked(unlockOfflineSnapshot).mockResolvedValue({
      residents: [],
      households: [],
      queuedLocations: [command],
    });
    let finish!: (value: { id: string }) => void;
    vi.mocked(uploadLocationCommand).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const view = render(
      <MemoryRouter>
        <LocationSync />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText("Offline app PIN"), {
      target: { value: "12345678" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Review queued locations" }),
    );
    await screen.findByText(/Synthetic tab upload/);
    fireEvent.click(screen.getByRole("button", { name: "Upload location" }));
    await waitFor(() => expect(uploadLocationCommand).toHaveBeenCalled());
    const signal = vi.mocked(uploadLocationCommand).mock.calls[0][1]!;
    if (action === "leave tab") view.unmount();
    else if (action === "lose connection") {
      fireEvent(window, new Event("offline"));
      expect(screen.queryByText(/Synthetic tab upload/)).toBeNull();
      expect(screen.getByText(/Connection lost/)).toBeTruthy();
    } else {
      fireEvent.click(
        screen.getByRole("button", { name: "Lock sync workspace" }),
      );
      expect(screen.queryByText(/Synthetic tab upload/)).toBeNull();
      expect(
        (screen.getByLabelText("Offline app PIN") as HTMLInputElement).value,
      ).toBe("");
    }
    expect(signal.aborted).toBe(true);
    finish({ id: command.operation_id });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(removeQueuedLocation).not.toHaveBeenCalled();
  },
);

test.each(["hide screen", "lock workspace"])(
  "an unlock completing after %s cannot restore decrypted queue details",
  async (action) => {
    vi.mocked(getSession).mockResolvedValue({
      managed: false,
      display_name: "synthetic-staff",
      health_only: false,
      role: null,
      authorization_revision: null,
      password_change_required: false,
      username: "synthetic-staff",
    });
    vi.mocked(checkServer).mockResolvedValue("reachable");
    vi.mocked(offlineSnapshotInfo).mockResolvedValue({
      owner: "synthetic-staff",
      expiresAt: Date.now() + 60000,
    });
    let finish!: (
      value: Awaited<ReturnType<typeof unlockOfflineSnapshot>>,
    ) => void;
    vi.mocked(unlockOfflineSnapshot).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    render(
      <MemoryRouter>
        <LocationSync />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText("Offline app PIN"), {
      target: { value: "12345678" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Review queued locations" }),
    );
    await waitFor(() => expect(unlockOfflineSnapshot).toHaveBeenCalled());
    if (action === "hide screen") {
      Object.defineProperty(document, "hidden", {
        configurable: true,
        value: true,
      });
      fireEvent(document, new Event("visibilitychange"));
    } else {
      fireEvent.click(
        screen.getByRole("button", { name: "Lock sync workspace" }),
      );
    }
    finish({ residents: [], households: [], queuedLocations: [] });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByText("No queued locations.")).toBeNull();
  },
);

test.each([
  [401, "Authentication required"],
  [403, "Permission denied"],
])(
  "upload HTTP %s retains the encrypted command and explains recovery",
  async (status, label) => {
    const command = prepareLocationCommand({
      operationId: "00000000-0000-4000-8000-000000000001",
      housingUnit: "00000000-0000-4000-8000-000000000002",
      expectedLocation: null,
      longitude: 0,
      latitude: 0,
      source: "Synthetic denied upload",
      collectionMethod: "Staff coordinate entry",
      accuracy: "",
      queuedAt: "2026-12-08T00:00:00Z",
    });
    vi.mocked(checkServer).mockResolvedValue("reachable");
    vi.mocked(getSession).mockResolvedValue({
      managed: false,
      display_name: "synthetic-staff",
      health_only: false,
      role: null,
      authorization_revision: null,
      password_change_required: false,
      username: "synthetic-staff",
    });
    vi.mocked(offlineSnapshotInfo).mockResolvedValue({
      owner: "synthetic-staff",
      expiresAt: Date.now() + 60000,
    });
    vi.mocked(unlockOfflineSnapshot).mockResolvedValue({
      residents: [],
      households: [],
      queuedLocations: [command],
    });
    vi.mocked(uploadLocationCommand).mockRejectedValue({
      isAxiosError: true,
      response: { status },
    });
    render(
      <MemoryRouter>
        <LocationSync />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText("Offline app PIN"), {
      target: { value: "12345678" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Review queued locations" }),
    );
    await screen.findByText(/Synthetic denied upload/);
    fireEvent.click(screen.getByRole("button", { name: "Upload location" }));
    await screen.findByText(new RegExp(String(label)));
    expect(removeQueuedLocation).not.toHaveBeenCalled();
    expect(screen.getByText("Pending synchronization: 1")).toBeTruthy();
  },
);

test("staff-triggered foreground retry uploads then removes the same encrypted operation", async () => {
  const command = prepareLocationCommand({
    operationId: "00000000-0000-4000-8000-000000000001",
    housingUnit: "00000000-0000-4000-8000-000000000002",
    expectedLocation: null,
    longitude: 124.1,
    latitude: 12.3,
    source: "Synthetic capture",
    collectionMethod: "Staff coordinate entry",
    accuracy: "",
    queuedAt: "2026-12-05T00:00:00Z",
  });
  vi.mocked(checkServer).mockResolvedValue("reachable");
  vi.mocked(getSession).mockResolvedValue({
    managed: false,
    display_name: "synthetic-staff",
    health_only: false,
    role: null,
    authorization_revision: null,
    password_change_required: false,
    username: "synthetic-staff",
  });
  vi.mocked(offlineSnapshotInfo).mockResolvedValue({
    owner: "synthetic-staff",
    expiresAt: Date.now() + 60000,
  });
  vi.mocked(unlockOfflineSnapshot).mockResolvedValue({
    residents: [],
    households: [],
    queuedLocations: [command],
  });
  vi.mocked(uploadLocationCommand).mockResolvedValue({
    id: command.operation_id,
  });
  vi.mocked(removeQueuedLocation).mockResolvedValue({
    residents: [],
    households: [],
    queuedLocations: [],
    locationConflictIds: [],
  });
  render(
    <MemoryRouter>
      <LocationSync />
    </MemoryRouter>,
  );
  fireEvent.change(screen.getByLabelText("Offline app PIN"), {
    target: { value: "12345678" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Review queued locations" }),
  );
  await screen.findByText(/Synthetic capture/);
  fireEvent.click(
    screen.getByRole("button", { name: "Retry up to 3 times while open" }),
  );
  await screen.findByText(/Location uploaded after 1 attempt/);
  expect(uploadLocationCommand).toHaveBeenCalledWith(
    command,
    expect.any(AbortSignal),
  );
  expect(removeQueuedLocation).toHaveBeenCalledWith(
    "12345678",
    command.operation_id,
  );
  await waitFor(() =>
    expect(screen.getByText("No queued locations.")).toBeTruthy(),
  );
});

test("backgrounding aborts an in-flight retry without removing the queued point", async () => {
  const command = prepareLocationCommand({
    operationId: "00000000-0000-4000-8000-000000000004",
    housingUnit: "00000000-0000-4000-8000-000000000005",
    expectedLocation: null,
    longitude: 124.2,
    latitude: 12.4,
    source: "Synthetic field capture",
    collectionMethod: "Staff coordinate entry",
    accuracy: "",
    queuedAt: "2026-12-05T00:00:00Z",
  });
  vi.mocked(checkServer).mockResolvedValue("reachable");
  vi.mocked(getSession).mockResolvedValue({
    managed: false,
    display_name: "synthetic-staff",
    health_only: false,
    role: null,
    authorization_revision: null,
    password_change_required: false,
    username: "synthetic-staff",
  });
  vi.mocked(offlineSnapshotInfo).mockResolvedValue({
    owner: "synthetic-staff",
    expiresAt: Date.now() + 60000,
  });
  vi.mocked(unlockOfflineSnapshot).mockResolvedValue({
    residents: [],
    households: [],
    queuedLocations: [command],
  });
  vi.mocked(uploadLocationCommand).mockImplementation(
    (_, signal) =>
      new Promise((_, reject) => {
        signal?.addEventListener(
          "abort",
          () => reject(new DOMException("Canceled", "AbortError")),
          { once: true },
        );
      }),
  );
  render(
    <MemoryRouter>
      <LocationSync />
    </MemoryRouter>,
  );
  fireEvent.change(screen.getByLabelText("Offline app PIN"), {
    target: { value: "12345678" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Review queued locations" }),
  );
  await screen.findByText(/Synthetic field capture/);
  fireEvent.click(
    screen.getByRole("button", { name: "Retry up to 3 times while open" }),
  );
  await waitFor(() => expect(uploadLocationCommand).toHaveBeenCalledOnce());
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  fireEvent(document, new Event("visibilitychange"));
  await waitFor(() =>
    expect(screen.queryByText(/Synthetic field capture/)).toBeNull(),
  );
  expect(removeQueuedLocation).not.toHaveBeenCalled();
  hidden.mockRestore();
});

test("429 during location upload preserves queue, shows wait countdown, and clears on lock", async () => {
  const command = prepareLocationCommand({
    operationId: "00000000-0000-4000-8000-000000000011",
    housingUnit: "00000000-0000-4000-8000-000000000012",
    expectedLocation: null,
    longitude: 124,
    latitude: 12,
    source: "Synthetic 429 upload",
    collectionMethod: "Staff coordinate entry",
    accuracy: "",
    queuedAt: "2026-12-08T00:00:00Z",
  });
  vi.mocked(checkServer).mockResolvedValue("reachable");
  vi.mocked(getSession).mockResolvedValue({
    managed: false,
    display_name: "synthetic-staff",
    health_only: false,
    role: null,
    authorization_revision: null,
    password_change_required: false,
    username: "synthetic-staff",
  });
  vi.mocked(offlineSnapshotInfo).mockResolvedValue({
    owner: "synthetic-staff",
    expiresAt: Date.now() + 60000,
  });
  vi.mocked(unlockOfflineSnapshot).mockResolvedValue({
    residents: [],
    households: [],
    queuedLocations: [command],
  });
  vi.mocked(uploadLocationCommand).mockRejectedValueOnce(
    new AxiosError("Too Many Requests", "ERR_BAD_REQUEST", undefined, undefined, {
      status: 429,
      data: { detail: "Try again later." },
      statusText: "Too Many Requests",
      headers: { "retry-after": "20" },
      config: { headers: {} } as never,
    }),
  );

  render(
    <MemoryRouter>
      <LocationSync />
    </MemoryRouter>,
  );
  fireEvent.change(screen.getByLabelText("Offline app PIN"), {
    target: { value: "12345678" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Review queued locations" }),
  );
  await screen.findByText(/Synthetic 429 upload/);

  fireEvent.click(screen.getByRole("button", { name: "Upload location" }));

  await screen.findByText(/Wait 20 seconds before trying again\./);
  expect(removeQueuedLocation).not.toHaveBeenCalled();
  expect(
    (screen.getByRole("button", { name: "Upload location" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(
    (
      screen.getByRole("button", {
        name: "Retry up to 3 times while open",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  expect(
    (screen.getByRole("button", { name: "Check database" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);

  fireEvent.click(screen.getByRole("button", { name: "Lock sync workspace" }));
  expect(
    screen.queryByText(/Wait \d+ seconds? before trying again\./),
  ).toBeNull();
  expect(
    (screen.getByRole("button", { name: "Check database" }) as HTMLButtonElement)
      .disabled,
  ).toBe(false);
});

// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import App from "./App";
import { api, getSession } from "./api";
import { clearOfflineSnapshot, offlineSnapshotInfo } from "./pwa/offlineVault";
import { announceLifecycleChange } from "./pwa/lifecycle";
vi.mock("./pwa/offlineVault", () => ({
  offlineSnapshotInfo: vi.fn(),
  clearOfflineSnapshot: vi.fn(),
}));
vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  getSession: vi.fn(),
  signIn: vi.fn(),
  cancelStaffRequests: vi.fn(),
  api: { get: vi.fn(), post: vi.fn() },
}));
vi.mock("./Workspace", () => ({
  default: ({ logout, username }: { logout: () => void; username: string }) => (
    <>
      <p>Main barangay workspace</p>
      <p>{username}</p>
      <button onClick={logout}>Sign out</button>
    </>
  ),
}));
vi.mock("./HealthWorkspace", () => ({
  default: () => <p>Protected health workspace</p>,
}));
vi.mock("./features/field/MobileFieldWorkspace", () => ({
  default: ({ offline }: { offline?: boolean }) => (
    <p>
      {offline
        ? "PIN-gated offline field interface"
        : "Dedicated authenticated field interface"}
    </p>
  ),
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
function page(
  path = "/residents",
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}

test("an invalid managed response purges private queries and blocks the offline field fallback", async () => {
  vi.mocked(getSession).mockResolvedValue({
    managed: false,
    username: "synthetic-before",
    display_name: "Synthetic Before",
    health_only: false,
    role: null,
    authorization_revision: null,
    password_change_required: false,
  });
  const client = page("/field/map");
  await screen.findByText("Dedicated authenticated field interface");
  client.setQueryData(["private-registry"], ["synthetic-private"]);
  vi.mocked(getSession).mockResolvedValue({
    username: "synthetic-unknown",
    role: null,
  } as never);
  act(() => announceLifecycleChange("session"));
  await screen.findByText("Online connection required");
  expect(client.getQueryData(["private-registry"])).toBeUndefined();
  expect(screen.queryByText("PIN-gated offline field interface")).toBeNull();
});

test("malformed cached managed state cannot briefly enter a legacy workspace", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData(["session"], {
    username: "synthetic-cached",
    role: null,
  });
  client.setQueryData(["private-registry"], ["synthetic-private"]);
  vi.mocked(getSession).mockResolvedValue({
    username: "synthetic-unknown",
    role: null,
  } as never);
  page("/field/map", client);
  await screen.findByText("Online connection required");
  expect(screen.queryByText("Main barangay workspace")).toBeNull();
  expect(
    screen.queryByText("Dedicated authenticated field interface"),
  ).toBeNull();
  await waitFor(() =>
    expect(client.getQueryData(["private-registry"])).toBeUndefined(),
  );
});

test.each(["/residents", "/field/map", "/field/offline"])(
  "managed identity without a role cannot enter a legacy workspace at %s",
  async (path) => {
    vi.mocked(getSession).mockResolvedValue({
      username: "synthetic-unassigned",
      display_name: "Synthetic Unassigned",
      managed: true,
      health_only: false,
      role: null,
      authorization_revision: "1",
      password_change_required: false,
    });
    page(path);
    await screen.findByText("Workspace access pending");
    expect(screen.queryByText("Main barangay workspace")).toBeNull();
    expect(
      screen.queryByText("Dedicated authenticated field interface"),
    ).toBeNull();
    expect(screen.queryByText("PIN-gated offline field interface")).toBeNull();
  },
);
test.each(["/residents", "/field", "/gis/properties", "/field/map"])(
  "healthcare-only login cannot render the main workspace at %s",
  async (path) => {
    vi.mocked(getSession).mockResolvedValue({
      managed: false,
      role: null,
      authorization_revision: null,
      password_change_required: false,
      username: "synthetic-healthcare",
      display_name: "Health Center Admin",
      health_only: true,
    });
    page(path);
    expect(await screen.findByText("Protected health workspace")).toBeTruthy();
    expect(screen.getByText("Signed in as Health Center Admin")).toBeTruthy();
    expect(screen.queryByText("Main barangay workspace")).toBeNull();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
  },
);
test("barangay administrator lands in the main workspace", async () => {
  vi.mocked(getSession).mockResolvedValue({
    managed: false,
    display_name: "synthetic-barangay",
    role: null,
    authorization_revision: null,
    password_change_required: false,
    username: "synthetic-barangay",
    health_only: false,
  });
  page();
  expect(await screen.findByText("Main barangay workspace")).toBeTruthy();
  expect(screen.queryByText("Protected health workspace")).toBeNull();
});

test.each(["/residents", "/field/map", "/field/offline"])(
  "temporary credential gates workspace and offline route %s",
  async (path) => {
    vi.mocked(getSession).mockResolvedValue({
      managed: true,
      display_name: "synthetic-restricted",
      health_only: false,
      role: "barangay_staff",
      authorization_revision: "1",
      username: "synthetic-restricted",
      password_change_required: true,
    });
    page(path);
    await screen.findByRole("heading", {
      name: "Change your temporary password",
    });
    expect(screen.queryByText("Main barangay workspace")).toBeNull();
    expect(screen.queryByText("PIN-gated offline field interface")).toBeNull();
    expect(
      screen.queryByText("Dedicated authenticated field interface"),
    ).toBeNull();
    await act(async () => window.dispatchEvent(new Event("offline")));
    await screen.findByText("Online connection required");
    expect(screen.queryByText("PIN-gated offline field interface")).toBeNull();
    act(() => window.dispatchEvent(new Event("online")));
  },
);

test("authorized field route opens dedicated UI while desktop GIS keeps the full workspace", async () => {
  vi.mocked(getSession).mockResolvedValue({
    managed: false,
    display_name: "synthetic-field",
    role: null,
    authorization_revision: null,
    password_change_required: false,
    username: "synthetic-field",
    health_only: false,
  });
  page("/field/map");
  expect(
    await screen.findByText("Dedicated authenticated field interface"),
  ).toBeTruthy();
  expect(screen.queryByText("Main barangay workspace")).toBeNull();
  cleanup();
  page("/gis/properties");
  expect(await screen.findByText("Main barangay workspace")).toBeTruthy();
});

test("an unavailable session service can reach only the prepared-copy field gate", async () => {
  vi.mocked(getSession).mockRejectedValue(
    new Error("Synthetic unavailable service"),
  );
  page("/field/map");
  expect(
    await screen.findByText("PIN-gated offline field interface"),
  ).toBeTruthy();
  expect(
    screen.queryByText("Dedicated authenticated field interface"),
  ).toBeNull();
});

test("anonymous online field navigation still requires staff login", async () => {
  vi.mocked(getSession).mockResolvedValue(null);
  page("/field/map");
  expect(await screen.findByText("Sign in to your workspace")).toBeTruthy();
  expect(
    screen.queryByText("Dedicated authenticated field interface"),
  ).toBeNull();
});

test("account switching removes previous private query data before reopening the workspace", async () => {
  vi.mocked(getSession).mockResolvedValue({
    managed: false,
    display_name: "staff-a",
    health_only: false,
    role: null,
    authorization_revision: null,
    password_change_required: false,
    username: "staff-a",
  });
  const client = page();
  await screen.findByText("staff-a");
  client.setQueryData(["private-registry"], {
    confidential: "previous account",
  });
  let finish!: (value: Awaited<ReturnType<typeof getSession>>) => void;
  vi.mocked(getSession).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  act(() => announceLifecycleChange("session"));
  await screen.findByText("Checking staff session...");
  expect(screen.queryByText("Main barangay workspace")).toBeNull();
  await act(async () =>
    finish({
      managed: false,
      display_name: "staff-b",
      health_only: false,
      role: null,
      authorization_revision: null,
      password_change_required: false,
      username: "staff-b",
    }),
  );
  await screen.findByText("staff-b");
  expect(client.getQueryData(["private-registry"])).toBeUndefined();
});

test("session expiration removes cached records and returns to login", async () => {
  vi.mocked(getSession).mockResolvedValue({
    managed: false,
    display_name: "staff-a",
    health_only: false,
    role: null,
    authorization_revision: null,
    password_change_required: false,
    username: "staff-a",
  });
  const client = page();
  await screen.findByText("staff-a");
  client.setQueryData(["private-registry"], ["synthetic-private"]);
  vi.mocked(getSession).mockResolvedValue(null);
  act(() => announceLifecycleChange("session"));
  await screen.findByText("Sign in to your workspace");
  expect(client.getQueryData(["private-registry"])).toBeUndefined();
});

test("sign-out warns about offline loss and cancellation keeps encrypted work", async () => {
  vi.mocked(getSession).mockResolvedValue({
    managed: false,
    display_name: "staff-a",
    health_only: false,
    role: null,
    authorization_revision: null,
    password_change_required: false,
    username: "staff-a",
  });
  vi.mocked(offlineSnapshotInfo).mockResolvedValue({
    owner: "staff-a",
    expiresAt: Date.now() + 60000,
  });
  page();
  await screen.findByText("staff-a");
  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
  await screen.findByText("Review offline work before signing out");
  expect(clearOfflineSnapshot).not.toHaveBeenCalled();
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Keep working" }));
  await screen.findByText("Main barangay workspace");
  expect(clearOfflineSnapshot).not.toHaveBeenCalled();
});

test("confirmed sign-out removes the offline copy and calls protected logout", async () => {
  vi.mocked(getSession).mockResolvedValue({
    managed: false,
    display_name: "staff-a",
    health_only: false,
    role: null,
    authorization_revision: null,
    password_change_required: false,
    username: "staff-a",
  });
  vi.mocked(offlineSnapshotInfo).mockResolvedValue({
    owner: "staff-a",
    expiresAt: Date.now() + 60000,
  });
  vi.mocked(api.post).mockImplementation(async () => {
    vi.mocked(getSession).mockResolvedValue(null);
    return { data: {} };
  });
  page();
  await screen.findByText("staff-a");
  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Sign out and remove offline copy",
    }),
  );
  await waitFor(() => expect(api.post).toHaveBeenCalledWith("auth/logout/"));
  expect(clearOfflineSnapshot).toHaveBeenCalledOnce();
  await screen.findByText("Sign in to your workspace");
});

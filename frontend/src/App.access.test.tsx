// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import App from "./App";
import { getSession } from "./api";
vi.mock("./api", () => ({
  getSession: vi.fn(),
  signIn: vi.fn(),
  api: { get: vi.fn(), post: vi.fn() },
}));
vi.mock("./Workspace", () => ({
  default: () => <p>Main barangay workspace</p>,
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
  vi.clearAllMocks();
});
function page(path = "/residents") {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
test.each(["/residents", "/field", "/gis/properties", "/field/map"])(
  "healthcare-only login cannot render the main workspace at %s",
  async (path) => {
    vi.mocked(getSession).mockResolvedValue({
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
    username: "synthetic-barangay",
    health_only: false,
  });
  page();
  expect(await screen.findByText("Main barangay workspace")).toBeTruthy();
  expect(screen.queryByText("Protected health workspace")).toBeNull();
});

test("authorized field route opens dedicated UI while desktop GIS keeps the full workspace", async () => {
  vi.mocked(getSession).mockResolvedValue({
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

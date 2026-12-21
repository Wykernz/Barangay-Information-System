// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AxiosError } from "axios";
import { api } from "../../api";
import AdministratorWorkspace from "./AdministratorWorkspace";

vi.mock("../../api", () => ({ api: { get: vi.fn(), post: vi.fn() } }));
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.forEach((client) => client.clear());
  clients.length = 0;
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

const identity = {
  id: 12,
  username: "synthetic-identity",
  display_name: "Synthetic Identity",
  managed: true,
  protected: false,
  role: null,
  is_active: false,
  initial_activation_pending: false,
  initial_role_assignment_eligible: true,
  temporary_password_eligible: false,
  authorization_revision: "9007199254740993",
  lifecycle_status: "unassigned",
};

async function page() {
  const rows: object[] = [];
  vi.mocked(api.get).mockImplementation(async (url) => ({
    data: String(url).includes("overview")
      ? {
          total_accounts: 1,
          active_accounts: 1,
          inactive_accounts: 0,
          managed_accounts: 1,
          system_administrators: 1,
        }
      : String(url).includes("accounts")
        ? { count: rows.length, next: null, previous: null, results: [...rows] }
        : {},
  }));
  vi.mocked(api.post).mockImplementation(async (url, payload) => {
    if (url === "administration/accounts/") {
      rows.push(identity);
      return { data: identity };
    }
    if (String(url).endsWith("/initial-role/")) {
      rows.splice(0, 1, {
        ...identity,
        role: "health_worker",
        initial_role_assignment_eligible: false,
        initial_activation_pending: true,
        temporary_password_eligible: true,
        lifecycle_status: "initial_credentials_pending",
      });
      return { data: rows[0] };
    }
    return { data: payload };
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <AdministratorWorkspace
        username="synthetic-admin"
        displayName="Synthetic Admin"
        logout={vi.fn()}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Open staff directory" }),
  );
  return rows;
}

async function create() {
  fireEvent.click(screen.getByRole("button", { name: "Add staff" }));
  expect(screen.queryByLabelText("Operational role")).toBeNull();
  fireEvent.change(screen.getByLabelText("Username"), {
    target: { value: identity.username },
  });
  fireEvent.change(screen.getByLabelText("Display name"), {
    target: { value: identity.display_name },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Create staff identity" }),
  );
  return await screen.findByRole("button", { name: "Assign role" });
}

test("create, confirm first role and issue credentials are distinct operations with exact string revisions", async () => {
  await page();
  const assign = await create();
  expect(api.post).toHaveBeenCalledWith(
    "administration/accounts/",
    { username: identity.username, display_name: identity.display_name },
    { signal: expect.any(AbortSignal) },
  );
  expect(api.post).toHaveBeenCalledTimes(1);
  expect(
    within(screen.getByRole("table")).getAllByText("Role not assigned").length,
  ).toBeTruthy();
  fireEvent.click(assign);
  const select = screen.getByLabelText("Operational role") as HTMLSelectElement;
  expect(select.value).toBe("");
  fireEvent.change(select, { target: { value: "health_worker" } });
  expect(api.post).toHaveBeenCalledTimes(1);
  expect(
    screen
      .getByRole("button", { name: "Confirm role assignment" })
      .matches(":disabled"),
  ).toBe(true);
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(
    screen.getByRole("button", { name: "Confirm role assignment" }),
  );
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      "administration/accounts/12/initial-role/",
      { role: "health_worker", expected_revision: "9007199254740993" },
      { signal: expect.any(AbortSignal) },
    ),
  );
  await screen.findByText(
    "Role assigned. Separately issue the initial temporary password in Account recovery.",
  );
  expect(api.post).toHaveBeenCalledTimes(2);
});

test("cancelling role selection does not assign or issue a credential", async () => {
  await page();
  const assign = await create();
  fireEvent.click(assign);
  fireEvent.change(screen.getByLabelText("Operational role"), {
    target: { value: "barangay_staff" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Cancel role assignment" }),
  );
  expect(api.post).toHaveBeenCalledTimes(1);
  expect(screen.queryByLabelText("Operational role")).toBeNull();
  expect(document.activeElement).toBe(assign);
});

test("stale assignment refreshes data and requires a new deliberate review", async () => {
  await page();
  fireEvent.click(await create());
  vi.mocked(api.post).mockRejectedValueOnce(
    new AxiosError("Conflict", undefined, undefined, undefined, {
      status: 409,
      statusText: "Conflict",
      data: {},
      headers: {},
      config: {} as never,
    }),
  );
  fireEvent.change(screen.getByLabelText("Operational role"), {
    target: { value: "barangay_staff" },
  });
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(
    screen.getByRole("button", { name: "Confirm role assignment" }),
  );
  await screen.findByRole("alert");
  expect(screen.queryByLabelText("Operational role")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Assign role" }));
  expect(
    (screen.getByLabelText("Operational role") as HTMLSelectElement).value,
  ).toBe("");
  expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(
    false,
  );
});

test("role and status filters are sent to the server and clear an unfinished role review", async () => {
  await page();
  fireEvent.click(await create());
  fireEvent.change(screen.getByLabelText("Filter by status"), {
    target: { value: "unassigned" },
  });
  expect(screen.queryByLabelText("Operational role")).toBeNull();
  fireEvent.change(screen.getByLabelText("Filter by role"), {
    target: { value: "unassigned" },
  });
  await waitFor(() =>
    expect(api.get).toHaveBeenCalledWith("administration/accounts/", {
      signal: expect.any(AbortSignal),
      params: { search: "", page: 1, role: "unassigned", status: "unassigned" },
    }),
  );
  const row = (await screen.findByText(identity.username)).closest("tr")!;
  expect(
    within(row)
      .getByRole("button", { name: "Deactivate" })
      .matches(":disabled"),
  ).toBe(true);
});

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

async function page(initialRows: object[] = []) {
  const rows: object[] = [...initialRows];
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
    await screen.findByRole(
      "button",
      { name: "Open staff directory" },
      { timeout: 5000 },
    ),
  );
  return rows;
}

async function accountDisclosure() {
  const row = (await screen.findByText(identity.username)).closest("tr")!;
  const summary = within(row).getByLabelText(
    `Actions for ${identity.username}`,
  );
  const details = summary.closest("details") as HTMLDetailsElement;

  expect(details).toBeTruthy();

  return { row, summary, details };
}

async function openAccountActions() {
  const { row, summary, details } = await accountDisclosure();

  if (!details.open) {
    fireEvent.click(summary);
  }

  expect(details.open).toBe(true);

  return within(row);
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
  const actions = await openAccountActions();
  return await actions.findByRole("button", { name: "Assign role" });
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
  const actions = await openAccountActions();
  fireEvent.click(actions.getByRole("button", { name: "Assign role" }));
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
  const actions = await openAccountActions();
  expect(
    actions.getByRole("button", { name: "Deactivate" }).matches(":disabled"),
  ).toBe(true);
});

test("staff account actions are initially collapsed", async () => {
  await page([identity]);

  const { details } = await accountDisclosure();

  expect(details.open).toBe(false);
  expect(api.post).not.toHaveBeenCalled();
});

test("opening and closing account actions does not mutate an account", async () => {
  await page([identity]);

  const { summary, details } = await accountDisclosure();

  fireEvent.click(summary);
  expect(details.open).toBe(true);
  expect(api.post).not.toHaveBeenCalled();

  fireEvent.click(summary);
  expect(details.open).toBe(false);
  expect(api.post).not.toHaveBeenCalled();
});

test("Escape dismisses account actions and restores disclosure focus", async () => {
  await page([
    {
      ...identity,
      role: "barangay_staff",
      is_active: true,
      lifecycle_status: "active",
      initial_role_assignment_eligible: false,
      session_revocation_eligible: true,
    },
  ]);

  const { summary, details } = await accountDisclosure();
  const actions = await openAccountActions();
  const revoke = actions.getByRole("button", { name: "Revoke sessions" });

  expect(details.contains(revoke)).toBe(true);
  expect((revoke as HTMLButtonElement).disabled).toBe(false);
  revoke.focus();
  expect(document.activeElement).toBe(revoke);

  fireEvent.keyDown(revoke, { key: "Escape" });

  expect(details.open).toBe(false);
  expect(document.activeElement).toBe(summary);
  expect(api.post).not.toHaveBeenCalled();
});

test("protected accounts do not expose staff action controls", async () => {
  await page([{ ...identity, protected: true }]);

  const row = (await screen.findByText(identity.username)).closest("tr")!;
  const actions = within(row);

  expect(actions.getByText("Protected")).toBeTruthy();
  expect(row.querySelector("details")).toBeNull();
  expect(actions.queryByRole("button", { name: "Assign role" })).toBeNull();
  expect(actions.queryByRole("button", { name: "Deactivate" })).toBeNull();
  expect(actions.queryByRole("button", { name: "Revoke sessions" })).toBeNull();
  expect(api.post).not.toHaveBeenCalled();
});

test("active sessions retains direct account-wide revocation", async () => {
  await page([
    {
      ...identity,
      role: "barangay_staff",
      is_active: true,
      lifecycle_status: "active",
      initial_role_assignment_eligible: false,
      session_revocation_eligible: true,
    },
  ]);

  fireEvent.click(screen.getByRole("button", { name: "Security" }));
  fireEvent.click(screen.getByRole("button", { name: "Active sessions" }));

  const row = (await screen.findByText(identity.username)).closest("tr")!;
  const actions = within(row);

  expect(row.querySelector("details")).toBeNull();
  expect(actions.getByRole("button", { name: "Revoke sessions" })).toBeTruthy();
  expect(actions.queryByRole("button", { name: "Assign role" })).toBeNull();
  expect(api.post).not.toHaveBeenCalled();
});

test("staff creation explains separate provisioning stages", async () => {
  await page();

  fireEvent.click(screen.getByRole("button", { name: "Add staff" }));

  const heading = screen.getByRole("heading", {
    name: "New staff identity",
  });

  const form = heading.closest("form")!;
  expect(form).toBeTruthy();

  const fields = within(form);

  expect(
    fields.getByText(
      /Create the account identity first\. Role assignment and initial password issuance are separate operations\./,
    ),
  ).toBeTruthy();

  expect(fields.getByLabelText("Username")).toBeTruthy();
  expect(fields.getByLabelText("Display name")).toBeTruthy();
  expect(fields.queryByLabelText("Operational role")).toBeNull();
  expect(form.querySelector('input[type="password"]')).toBeNull();
  expect(api.post).not.toHaveBeenCalled();
});

test("initial role review identifies the selected account before confirmation", async () => {
  await page([identity]);

  const actions = await openAccountActions();
  fireEvent.click(actions.getByRole("button", { name: "Assign role" }));

  const panel = screen
    .getByRole("heading", { name: "Assign initial role" })
    .closest<HTMLElement>(".bims-admin-form-panel")!;

  expect(panel).toBeTruthy();

  const review = within(panel);

  expect(review.getByText(identity.display_name)).toBeTruthy();
  expect(review.getByText(identity.username)).toBeTruthy();
  expect(review.getByText("Current role")).toBeTruthy();
  expect(review.getByText("Role not assigned")).toBeTruthy();

  expect(
    review.getByText("This assigns a role only. No password is issued."),
  ).toBeTruthy();

  fireEvent.change(review.getByLabelText("Operational role"), {
    target: { value: "health_worker" },
  });

  expect(
    review
      .getByRole("button", { name: "Confirm role assignment" })
      .matches(":disabled"),
  ).toBe(true);

  expect(api.post).not.toHaveBeenCalled();
});

test("unassigned staff exposes role assignment without opening more actions", async () => {
  await page([identity]);

  const { details } = await accountDisclosure();
  const row = details.closest("tr")!;
  const assign = within(row).getByRole("button", {
    name: "Assign role",
  });

  expect(details.open).toBe(false);
  expect(details.contains(assign)).toBe(false);
  expect((assign as HTMLButtonElement).disabled).toBe(false);

  fireEvent.click(assign);

  expect(
    screen.getByRole("heading", {
      name: "Assign initial role",
    }),
  ).toBeTruthy();

  expect(api.post).not.toHaveBeenCalled();
});

test("active staff exposes deactivation without opening more actions", async () => {
  await page([
    {
      ...identity,
      role: "barangay_staff",
      is_active: true,
      lifecycle_status: "active",
      initial_role_assignment_eligible: false,
    },
  ]);

  const { details } = await accountDisclosure();
  const row = details.closest("tr")!;
  const deactivate = within(row).getByRole("button", {
    name: "Deactivate",
  });

  expect(details.open).toBe(false);
  expect(details.contains(deactivate)).toBe(false);
  expect((deactivate as HTMLButtonElement).disabled).toBe(false);
  expect(api.post).not.toHaveBeenCalled();
});

test("inactive staff recovery shortcut does not reactivate automatically", async () => {
  await page([
    {
      ...identity,
      role: "barangay_staff",
      is_active: false,
      initial_activation_pending: false,
      initial_role_assignment_eligible: false,
      reactivation_eligible: true,
      lifecycle_status: "deactivated",
    },
  ]);

  const { details } = await accountDisclosure();
  const row = details.closest("tr")!;
  const recovery = within(row).getByRole("button", {
    name: "Review reactivation",
  });

  expect(details.contains(recovery)).toBe(false);

  fireEvent.click(recovery);

  expect(
    screen.getByRole("heading", {
      name: "Account recovery",
    }),
  ).toBeTruthy();

  expect(
    (screen.getByLabelText("Search usernames") as HTMLInputElement).value,
  ).toBe(identity.username);

  expect(api.post).not.toHaveBeenCalled();
});

test("password recovery shortcut does not issue credentials automatically", async () => {
  await page([
    {
      ...identity,
      role: "barangay_staff",
      initial_role_assignment_eligible: false,
      initial_activation_pending: true,
      temporary_password_eligible: true,
      reactivation_eligible: false,
      lifecycle_status: "initial_credentials_pending",
    },
  ]);

  const { details } = await accountDisclosure();
  const row = details.closest("tr")!;
  const recovery = within(row).getByRole("button", {
    name: "Open password recovery",
  });

  expect(details.contains(recovery)).toBe(false);

  fireEvent.click(recovery);

  expect(
    screen.getByRole("heading", {
      name: "Account recovery",
    }),
  ).toBeTruthy();

  expect(api.post).not.toHaveBeenCalled();
});

test("deactivation cancellation prevents account mutation", async () => {
  await page([
    {
      ...identity,
      role: "barangay_staff",
      is_active: true,
      lifecycle_status: "active",
      initial_role_assignment_eligible: false,
    },
  ]);

  const { details } = await accountDisclosure();
  const row = details.closest("tr")!;
  const deactivate = within(row).getByRole("button", {
    name: "Deactivate",
  });

  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);

  try {
    expect(details.open).toBe(false);

    fireEvent.click(deactivate);

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith(`Deactivate ${identity.username}?`);

    expect(api.post).not.toHaveBeenCalled();
  } finally {
    confirm.mockRestore();
  }
});

test("confirmed deactivation submits only the selected account request", async () => {
  await page([
    {
      ...identity,
      role: "barangay_staff",
      is_active: true,
      lifecycle_status: "active",
      initial_role_assignment_eligible: false,
    },
  ]);

  const { details } = await accountDisclosure();
  const row = details.closest("tr")!;
  const deactivate = within(row).getByRole("button", {
    name: "Deactivate",
  });

  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);

  try {
    expect(api.post).not.toHaveBeenCalled();

    fireEvent.click(deactivate);

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith(`Deactivate ${identity.username}?`);

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledTimes(1);
    });

    const request = vi.mocked(api.post).mock.calls[0];

    expect(request[0]).toBe(
      `administration/accounts/${identity.id}/deactivate/`,
    );

    expect(request[1]).toEqual({});
  } finally {
    confirm.mockRestore();
  }
});

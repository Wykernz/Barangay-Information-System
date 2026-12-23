// @vitest-environment jsdom

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
  onlineManager,
} from "@tanstack/react-query";
import { api } from "../../api";
import IndividualPermissionViewer from "./IndividualPermissionViewer";

vi.mock("../../api", () => ({
  api: { get: vi.fn(), post: vi.fn() },
}));

const account = {
  id: 2,
  username: "synthetic-staff",
  display_name: "Synthetic Staff",
  role: "barangay_staff",
  is_active: true,
};

const recordId = "11111111-2222-4333-8444-555555555555";
const reference = "RES-123456789A";
const reason = "Reviewed permission for assigned duties.";

const grant = {
  capability: "resident.view",
  resource: "resident",
  record_id: recordId,
  scope: "record",
  policy_compatible: true,
};

const endpoint = "administration/accounts/2/permissions/";

function permissionData() {
  return {
    account_id: 2,
    username: account.username,
    display_name: account.display_name,
    role: account.role,
    authorization_revision: "7",
    managed: true,
    protected: false,
    is_active: true,
    password_change_required: false,
    policy_available: true,
    grants_require_review: false,
    permission_editing_eligible: true,
    assignable_capabilities: [
      {
        capability: "resident.view",
        resources: ["resident"],
      },
    ],
    capabilities: [
      {
        capability: "resident.view",
        decision: "restricted",
      },
    ],
    grants: [] as typeof grant[],
  };
}

const clients: QueryClient[] = [];

beforeEach(() => {
  onlineManager.setOnline(true);
  vi.spyOn(window.navigator, "onLine", "get")
    .mockReturnValue(true);

  vi.spyOn(document, "hidden", "get")
    .mockReturnValue(false);
});

afterEach(() => {
  cleanup();
  clients.forEach((client) => client.clear());
  clients.length = 0;
  onlineManager.setOnline(true);
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

async function page(
  options: {
    existingGrant?: boolean;
    eligible?: boolean;
    outcome?: "success" | "uncertain" | "invalid" | "refresh-failure" | "stale-refresh";
  } = {},
) {
  const state = permissionData();

  if (options.existingGrant) {
    state.grants = [grant];
  }

  if (options.eligible === false) {
    state.permission_editing_eligible = false;
    state.assignable_capabilities = [];
  }

  let refreshFails = false;

  vi.mocked(api.get).mockImplementation(async (url) => {
    if (url === "auth/csrf/") {
      return { data: {} };
    }

    if (url === "administration/accounts/") {
      return {
        data: {
          count: 1,
          next: null,
          previous: null,
          results: [account],
        },
      };
    }

    if (url === endpoint) {
      if (refreshFails) {
        throw new Error("Synthetic refresh failure");
      }

      return {
        data: structuredClone(state),
      };
    }

    throw new Error(`Unexpected GET: ${url}`);
  });

  vi.mocked(api.post).mockImplementation(async (url) => {
    if (url === `${endpoint}resident-lookup/`) {
      return {
        status: 200,
        data: {
          account_id: 2,
          authorization_revision: state.authorization_revision,
          capability: "resident.view",
          resource: "resident",
          reference,
          record_id: recordId,
          display_name: "Synthetic Resident",
        },
      };
    }

    const operation =
      url === `${endpoint}grant/`
        ? "grant"
        : url === `${endpoint}revoke/`
          ? "revoke"
          : null;

    if (!operation) {
      throw new Error(`Unexpected POST: ${url}`);
    }

    if (options.outcome === "uncertain") {
      throw new Error("Synthetic connection failure");
    }

    if (options.outcome === "invalid") {
      return {
        status: 200,
        data: {
          account_id: 99,
          authorization_revision: "8",
          operation,
          capability: "resident.view",
          resource: "resident",
          record_id: recordId,
        },
      };
    }

    if (options.outcome !== "stale-refresh") {
      state.authorization_revision = "8";
      state.grants = operation === "grant" ? [grant] : [];
    }

    if (options.outcome === "refresh-failure") {
      refreshFails = true;
    }

    return {
      status: 200,
      data: {
        account_id: 2,
        authorization_revision: "8",
        operation,
        capability: "resident.view",
        resource: "resident",
        record_id: recordId,
      },
    };
  });

  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });

  clients.push(client);

  render(
    <QueryClientProvider client={client}>
      <IndividualPermissionViewer
        username="synthetic-issuer"
      />
    </QueryClientProvider>,
  );

  fireEvent.click(
    await screen.findByRole("button", {
      name: /Synthetic Staff/,
    }),
  );

  await screen.findByRole("heading", {
    name: "Stored individual grants",
  });

  return { client, state };
}

function fillReview() {
  fireEvent.change(
    screen.getByLabelText("Reason for permission change"),
    { target: { value: reason } },
  );

  fireEvent.click(
    screen.getByLabelText(/I have reviewed the account/),
  );

  fireEvent.change(
    screen.getByLabelText("Your authenticator code"),
    { target: { value: "123456" } },
  );
}

async function openAssignment() {
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Assign permission",
    }),
  );

  fireEvent.change(
    screen.getByLabelText("Resident reference number"),
    { target: { value: reference } },
  );

  fireEvent.click(
    screen.getByRole("button", {
      name: "Find resident",
    }),
  );

  await screen.findByText("Synthetic Resident");

  fillReview();
}

function submit(operation = "assignment") {
  fireEvent.click(
    screen.getByRole("button", {
      name: `Confirm ${operation}`,
    }),
  );
}

function mutationCalls(operation: string) {
  return vi.mocked(api.post).mock.calls.filter(
    ([url]) => url === `${endpoint}${operation}/`,
  );
}

test("assignment sends exact mutation and refreshes stored grants", async () => {
  const { client } = await page();

  const invalidate = vi.spyOn(client, "invalidateQueries");

  await openAssignment();
  submit();

  await screen.findByText(
    /Permission assignment confirmed/,
  );

  expect(mutationCalls("grant")).toHaveLength(1);

  expect(api.post).toHaveBeenCalledWith(
    `${endpoint}grant/`,
    {
      capability: "resident.view",
      resource: "resident",
      record_id: recordId,
      expected_revision: "7",
      reason,
      code: "123456",
      review_confirmed: true,
    },
    expect.objectContaining({
      signal: expect.any(AbortSignal),
    }),
  );

  expect(invalidate).toHaveBeenCalledWith(
    expect.objectContaining({
      queryKey: [
        "administration",
        "synthetic-issuer",
      ],
    }),
  );

  await screen.findByText(
    `Record reference: ${recordId}`,
  );

  expect(
    screen.queryByLabelText("Your authenticator code"),
  ).toBeNull();

  expect(
    JSON.stringify(client.getQueryCache().getAll()
      .map((query) => query.state.data)),
  ).not.toContain("123456");
});

test("revocation sends exact stored grant and refreshes viewer", async () => {
  await page({ existingGrant: true });

  fireEvent.click(
    screen.getByRole("button", { name: "Revoke" }),
  );

  fillReview();
  submit("revocation");

  await screen.findByText(
    /Permission revocation confirmed/,
  );

  expect(mutationCalls("revoke")).toHaveLength(1);

  expect(api.post).toHaveBeenCalledWith(
    `${endpoint}revoke/`,
    expect.objectContaining({
      capability: "resident.view",
      resource: "resident",
      record_id: recordId,
      expected_revision: "7",
    }),
    expect.anything(),
  );

  await screen.findByText(
    "No individual grants are stored for this account.",
  );
});

test("ineligible account cannot open permission editing", async () => {
  await page({
    existingGrant: true,
    eligible: false,
  });

  expect(
    screen.queryByRole("button", {
      name: "Assign permission",
    }),
  ).toBeNull();

  expect(
    screen.queryByRole("button", { name: "Revoke" }),
  ).toBeNull();

  expect(api.post).not.toHaveBeenCalled();
});

test("uncertain mutation outcome locks permission editing", async () => {
  await page({ outcome: "uncertain" });

  await openAssignment();
  submit();

  await screen.findByText(
    "Permission editing temporarily locked",
  );

  expect(mutationCalls("grant")).toHaveLength(1);

  expect(
    screen.queryByRole("button", {
      name: "Assign permission",
    }),
  ).toBeNull();

  const searchInput = screen.getByLabelText(
    "Search accounts",
  ) as HTMLInputElement;

  expect(searchInput.disabled).toBe(true);
});

test("invalid mutation response cannot confirm success", async () => {
  await page({ outcome: "invalid" });

  await openAssignment();
  submit();

  await screen.findByText(
    "Permission editing temporarily locked",
  );

  expect(
    screen.queryByText(/Permission assignment confirmed/),
  ).toBeNull();

  expect(mutationCalls("grant")).toHaveLength(1);
});

test("confirmed mutation with failed refresh stays locked", async () => {
  await page({ outcome: "refresh-failure" });

  await openAssignment();
  submit();

  await screen.findByText(
    /The server confirmed the change, but refreshing failed/,
  );

  expect(
    screen.getByText(
      "Permission editing temporarily locked",
    ),
  ).toBeTruthy();

  expect(mutationCalls("grant")).toHaveLength(1);
});

test("offline transition closes active permission review", async () => {
  await page();

  await openAssignment();

  fireEvent(window, new Event("offline"));

  await waitFor(() => {
    expect(
      screen.queryByLabelText("Your authenticator code"),
    ).toBeNull();
  });

  expect(mutationCalls("grant")).toHaveLength(0);
});


test("confirmed mutation with stale refresh stays locked", async () => {
  await page({ outcome: "stale-refresh" });

  await openAssignment();
  submit();

  await waitFor(() => {
    expect(mutationCalls("grant")).toHaveLength(1);
  });

  await waitFor(() => {
    expect(
      screen.queryByLabelText("Your authenticator code"),
    ).toBeNull();

    expect(
      screen.getByText(
        "Permission editing temporarily locked",
      ),
    ).toBeTruthy();

    expect(
      screen.queryByRole("button", {
        name: "Assign permission",
      }),
    ).toBeNull();
  });

  expect(
    screen.queryByText(/Permission assignment confirmed/),
  ).toBeNull();
});


async function verifyCurrentPermissions() {
  const button = await screen.findByRole("button", {
    name: "Verify current permissions",
  }) as HTMLButtonElement;

  await waitFor(() => {
    expect(button.disabled).toBe(false);
  });

  fireEvent.click(button);
}

test("manual verification rejects stale confirmed revision", async () => {
  await page({ outcome: "stale-refresh" });

  await openAssignment();
  submit();

  await screen.findByText(
    "Permission editing temporarily locked",
  );

  await verifyCurrentPermissions();

  await screen.findByText(
    /The earlier operation remains unconfirmed/,
  );

  expect(
    screen.getByText("Permission editing temporarily locked"),
  ).toBeTruthy();

  expect(
    screen.queryByRole("button", {
      name: "Assign permission",
    }),
  ).toBeNull();

  expect(mutationCalls("grant")).toHaveLength(1);
});

test("manual verification accepts updated confirmed revision", async () => {
  const { state } = await page({
    outcome: "stale-refresh",
  });

  await openAssignment();
  submit();

  await screen.findByText(
    /The server confirmed the change, but refreshing failed/,
  );

  state.authorization_revision = "8";
  state.grants = [grant];

  await verifyCurrentPermissions();

  await screen.findByText(
    /Authorization information refreshed/,
  );

  expect(
    screen.queryByText("Permission editing temporarily locked"),
  ).toBeNull();

  await screen.findByText(
    `Record reference: ${recordId}`,
  );

  expect(mutationCalls("grant")).toHaveLength(1);
});

test("manual verification rejects final cache revision regression", async () => {
  const { state, client } = await page({
    outcome: "stale-refresh",
  });

  await openAssignment();
  submit();

  await screen.findByText(
    /The server confirmed the change, but refreshing failed/,
  );

  state.authorization_revision = "8";
  state.grants = [grant];

  const original = client.refetchQueries.bind(client);

  vi.spyOn(client, "refetchQueries")
    .mockImplementationOnce(async (filters, options) => {
      state.authorization_revision = "7";
      state.grants = [];

      await original(filters, options);
    });

  await verifyCurrentPermissions();

  await screen.findByText(
    "Permission reconciliation failed. Editing remains locked.",
  );

  expect(
    screen.getByText("Permission editing temporarily locked"),
  ).toBeTruthy();

  expect(
    screen.queryByRole("button", {
      name: "Assign permission",
    }),
  ).toBeNull();

  expect(mutationCalls("grant")).toHaveLength(1);
});

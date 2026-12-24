// @vitest-environment jsdom

import { afterEach, expect, test, vi } from "vitest";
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
import SecurityEventsWorkspace from "./SecurityEventsWorkspace";
import RolePolicyViewer from "./RolePolicyViewer";

vi.mock("../../api", () => ({
  api: { get: vi.fn(), post: vi.fn() },
}));

const clients: QueryClient[] = [];

afterEach(() => {
  cleanup();
  clients.forEach((client) => client.clear());
  clients.length = 0;
  vi.restoreAllMocks();
  vi.resetAllMocks();
  onlineManager.setOnline(true);
});

function mount(component: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });

  clients.push(client);

  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        {component}
      </QueryClientProvider>,
    ),
  };
}

const event = {
  id: "11111111-2222-4333-8444-555555555555",
  occurred_at: "2026-12-23T08:00:00Z",
  action: "accounts.admin.mfa_recovery_completed",
  label: "Replacement authenticator confirmed",
  category: "authenticator",
  outcome: "success",
  actor_username: null,
};

function eventPage(overrides = {}) {
  return {
    page: 1,
    page_size: 25,
    has_previous: false,
    has_next: false,
    results: [event],
    ...overrides,
  };
}

const roles = [
  "system_admin",
  "barangay_admin",
  "barangay_staff",
  "health_worker",
];

function policyResponse() {
  return {
    roles: roles.map((role) => ({
      role,
      capabilities: [
        {
          capability: "security.manage",
          decision: role === "system_admin"
            ? "allowed"
            : "denied",
        },
        {
          capability: "resident.view",
          decision: role === "system_admin"
            ? "denied"
            : "restricted",
        },
      ],
    })),
  };
}

test.each([
  "security-events",
  "administrative-audit",
] as const)("uses the correct private endpoint: %s", async (scope) => {
  vi.mocked(api.get).mockResolvedValue({
    status: 200,
    data: eventPage(),
  });

  mount(
    <SecurityEventsWorkspace
      username="synthetic-admin"
      scope={scope}
    />,
  );

  await screen.findByText(event.label);

  expect(api.get).toHaveBeenCalledWith(
    `administration/accounts/${scope}/`,
    expect.objectContaining({
      params: { page: 1 },
    }),
  );

  expect(screen.getByText("Unavailable")).toBeTruthy();
  expect(api.post).not.toHaveBeenCalled();
});

test.each([
  { page: 2 },
  { page_size: 100 },
  { has_previous: true },
  { results: [event, event] },
  { results: [{ ...event, category: "unknown" }] },
  { results: [{ ...event, outcome: "unknown" }] },
  { results: [{ ...event, occurred_at: "invalid" }] },
  { results: [{ ...event, action: "unclassified.action" }] },
  { results: [{ ...event, metadata: "private" }] },
])("rejects malformed event responses: %j", async (overrides) => {
  vi.mocked(api.get).mockResolvedValue({
    status: 200,
    data: eventPage(overrides),
  });

  const { client } = mount(
    <SecurityEventsWorkspace username="synthetic-admin" />,
  );

  await waitFor(() => {
    const queries = client.getQueryCache().getAll();

    expect(
      queries.some(
        (query) =>
          query.state.status === "error" &&
          query.state.error instanceof Error &&
          query.state.error.message ===
            "Invalid security event response.",
      ),
    ).toBe(true);
  });

  expect(screen.queryByText(event.label)).toBeNull();
});

test("pagination requests the next and previous pages", async () => {
  vi.mocked(api.get).mockImplementation(async (_url, config) => {
    const params = config?.params as
      | { page?: number }
      | undefined;

    const page = params?.page ?? 1;

    return {
      status: 200,
      data: eventPage({
        page,
        has_previous: page > 1,
        has_next: page === 1,
        results: [{
          ...event,
          label: `Synthetic event page ${page}`,
        }],
      }),
    };
  });

  mount(
    <SecurityEventsWorkspace username="synthetic-admin" />,
  );

  await screen.findByText("Synthetic event page 1");

  fireEvent.click(
    screen.getByRole("button", { name: "Next" }),
  );

  await screen.findByText("Synthetic event page 2");

  fireEvent.click(
    screen.getByRole("button", { name: "Previous" }),
  );

  await screen.findByText("Synthetic event page 1");
});

test("offline transition removes displayed private events", async () => {
  vi.mocked(api.get).mockResolvedValue({
    status: 200,
    data: eventPage(),
  });

  mount(
    <SecurityEventsWorkspace username="synthetic-admin" />,
  );

  await screen.findByText(event.label);

  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);

  onlineManager.setOnline(false);
  fireEvent(window, new Event("offline"));

  await waitFor(() => {
    expect(screen.queryByText(event.label)).toBeNull();
  });
});

test("unmount removes private event query data", async () => {
  vi.mocked(api.get).mockResolvedValue({
    status: 200,
    data: eventPage(),
  });

  const { client, unmount } = mount(
    <SecurityEventsWorkspace username="synthetic-admin" />,
  );

  await screen.findByText(event.label);

  unmount();

  expect(
    client.getQueryCache().findAll({
      queryKey: [
        "administration",
        "synthetic-admin",
        "security-events",
      ],
    }),
  ).toHaveLength(0);
});

test("role policy uses the read-only policy endpoint", async () => {
  vi.mocked(api.get).mockResolvedValue({
    data: policyResponse(),
  });

  const { client } = mount(
    <RolePolicyViewer username="synthetic-admin" />,
  );

  await waitFor(() => {
    expect(
      client.getQueryState([
        "administrator-role-policies",
        "synthetic-admin",
      ])?.status,
    ).toBe("success");
  });

  expect(api.get).toHaveBeenCalledWith(
    "administration/accounts/role-policies/",
    expect.anything(),
  );

  expect(api.post).not.toHaveBeenCalled();
});

test.each([
  "missing-role",
  "duplicate-role",
  "unknown-role",
  "invalid-decision",
  "duplicate-capability",
  "inconsistent-capabilities",
])("rejects malformed role policy: %s", async (defect) => {
  const data = policyResponse();

  switch (defect) {
    case "missing-role":
      data.roles.pop();
      break;
    case "duplicate-role":
      data.roles[1].role = data.roles[0].role;
      break;
    case "unknown-role":
      data.roles[0].role = "unknown";
      break;
    case "invalid-decision":
      data.roles[0].capabilities[0].decision = "unknown";
      break;
    case "duplicate-capability":
      data.roles[0].capabilities.push(
        data.roles[0].capabilities[0],
      );
      break;
    case "inconsistent-capabilities":
      data.roles[0].capabilities.pop();
      break;
  }

  vi.mocked(api.get).mockResolvedValue({ data });

  const { client } = mount(
    <RolePolicyViewer username="synthetic-admin" />,
  );

  await waitFor(() => {
    expect(
      client.getQueryState([
        "administrator-role-policies",
        "synthetic-admin",
      ])?.status,
    ).toBe("error");
  });

  expect(api.post).not.toHaveBeenCalled();
});

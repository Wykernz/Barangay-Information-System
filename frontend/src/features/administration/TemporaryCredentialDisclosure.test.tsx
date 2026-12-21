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
import { api } from "../../api";
import AdministratorWorkspace from "./AdministratorWorkspace";

vi.mock("../../api", () => ({ api: { get: vi.fn(), post: vi.fn() } }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

async function disclose({ active = true, pending = false, issue = true } = {}) {
  vi.mocked(api.get).mockImplementation(async (url) => ({
    data: String(url).includes("overview")
      ? {
          total_accounts: 2,
          active_accounts: 2,
          inactive_accounts: 0,
          managed_accounts: 2,
          system_administrators: 1,
        }
      : String(url).includes("accounts")
        ? {
            count: 1,
            next: null,
            previous: null,
            results: [
              {
                id: 2,
                username: "synthetic-staff",
                display_name: "Synthetic Staff",
                role: "barangay_staff",
                is_active: active,
                initial_activation_pending: pending,
                managed: true,
                protected: false,
                temporary_password_eligible: active || pending,
                authorization_revision: "1",
                initial_role_assignment_eligible: false,
              },
            ],
          }
        : {},
  }));
  vi.mocked(api.post).mockResolvedValue({
    data: {
      temporary_password: "Synthetic-Once-Only-2026!",
      expires_in_seconds: 86400,
    },
  });
  vi.spyOn(window, "confirm").mockReturnValue(true);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <AdministratorWorkspace
        username="synthetic-issuer"
        displayName="Synthetic Issuer"
        logout={vi.fn()}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Account recovery" }));
  if (!issue) return client;
  fireEvent.click(
    await screen.findByRole("button", { name: "Issue temporary password" }),
  );
  await screen.findByText("Synthetic-Once-Only-2026!");
  return client;
}

test("credential is disclosed only in component state and clears on dismissal", async () => {
  const client = await disclose();
  expect(
    JSON.stringify(
      client
        .getQueryCache()
        .getAll()
        .map((q) => q.state.data),
    ),
  ).not.toContain("Synthetic-Once-Only-2026!");
  expect(JSON.stringify(localStorage)).not.toContain(
    "Synthetic-Once-Only-2026!",
  );
  fireEvent.click(screen.getByRole("button", { name: "Dismiss credential" }));
  expect(screen.queryByText("Synthetic-Once-Only-2026!")).toBeNull();
});

test("leaving recovery clears the credential", async () => {
  await disclose();
  fireEvent.click(screen.getByRole("button", { name: "Overview" }));
  expect(screen.queryByText("Synthetic-Once-Only-2026!")).toBeNull();
});

test("backgrounding clears the credential", async () => {
  await disclose();
  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  fireEvent(document, new Event("visibilitychange"));
  await waitFor(() =>
    expect(screen.queryByText("Synthetic-Once-Only-2026!")).toBeNull(),
  );
});

test("inactive accounts without pending eligibility cannot issue credentials", async () => {
  await disclose({ active: false, issue: false });
  const button = await screen.findByRole("button", {
    name: "Issue temporary password",
  });
  expect(button.matches(":disabled")).toBe(true);
  expect(screen.getByText("Inactive: activation review required")).toBeTruthy();
  expect(api.post).not.toHaveBeenCalled();
});

test("a newly provisioned pending account can issue its initial credential", async () => {
  await disclose({ active: false, pending: true });
  expect(screen.getByText("Synthetic-Once-Only-2026!")).toBeTruthy();
});

async function beginDelayedDisclosure() {
  await disclose({ issue: false });

  let resolveResponse!: (value: {
    data: {
      temporary_password: string;
      expires_in_seconds: number;
    };
  }) => void;

  const response = new Promise<{
    data: {
      temporary_password: string;
      expires_in_seconds: number;
    };
  }>((resolve) => {
    resolveResponse = resolve;
  });

  vi.mocked(api.post).mockReturnValueOnce(response);

  fireEvent.click(
    await screen.findByRole("button", {
      name: "Issue temporary password",
    }),
  );

  await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));

  const signal = vi.mocked(api.post).mock.calls[0][2]?.signal;

  return {
    signal,
    async finish() {
      await act(async () => {
        resolveResponse({
          data: {
            temporary_password: "Synthetic-Delayed-Credential!",
            expires_in_seconds: 86400,
          },
        });
        await response;
      });
    },
  };
}

test("pending credential is discarded after leaving recovery", async () => {
  const request = await beginDelayedDisclosure();

  fireEvent.click(screen.getByRole("button", { name: "Overview" }));

  await request.finish();

  expect(request.signal?.aborted).toBe(true);
  expect(screen.queryByText("Synthetic-Delayed-Credential!")).toBeNull();
});

test("pending credential is discarded after leaving and returning", async () => {
  const request = await beginDelayedDisclosure();

  fireEvent.click(screen.getByRole("button", { name: "Overview" }));
  fireEvent.click(screen.getByRole("button", { name: "Account recovery" }));

  await request.finish();

  expect(request.signal?.aborted).toBe(true);
  expect(screen.queryByText("Synthetic-Delayed-Credential!")).toBeNull();

  await waitFor(() =>
    expect(
      screen
        .getByRole("button", {
          name: "Issue temporary password",
        })
        .matches(":disabled"),
    ).toBe(false),
  );
});

test("pending credential is discarded when signing out", async () => {
  const request = await beginDelayedDisclosure();

  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

  await request.finish();

  expect(request.signal?.aborted).toBe(true);
  expect(screen.queryByText("Synthetic-Delayed-Credential!")).toBeNull();
});

test.each([
  { expires_in_seconds: 86400 },
  { temporary_password: "", expires_in_seconds: 86400 },
  {
    temporary_password: "Synthetic-Invalid-Credential!",
    expires_in_seconds: 0,
  },
  {
    temporary_password: "Synthetic-Invalid-Credential!",
    expires_in_seconds: "86400",
  },
  {
    temporary_password: "Synthetic-Invalid-Credential!",
  },
])(
  "malformed staff credential response shows uncertainty without disclosure: %j",
  async (data) => {
    await disclose({ issue: false });

    vi.mocked(api.post).mockResolvedValueOnce({ data });

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Issue temporary password",
      }),
    );

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toBe(
      "The credential response could not be verified. The password may already have been issued. Refresh and review the account before taking further action.",
    );

    expect(screen.queryByRole("status")).toBeNull();

    expect(screen.queryByText("Synthetic-Invalid-Credential!")).toBeNull();

    expect(
      screen.queryByRole("button", {
        name: "Dismiss credential",
      }),
    ).toBeNull();

    expect(api.post).toHaveBeenCalledTimes(1);
  },
);

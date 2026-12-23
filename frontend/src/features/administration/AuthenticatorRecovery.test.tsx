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
} from "@tanstack/react-query";
import { api } from "../../api";
import AdministratorWorkspace from "./AdministratorWorkspace";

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
});

const reason = "Administrator identity and recovery eligibility reviewed.";

const account = {
  id: 2,
  username: "synthetic-administrator",
  display_name: "Synthetic Administrator",
  role: "system_admin",
  managed: true,
  protected: false,
  is_active: true,
  authorization_revision: "9007199254740993",
  authenticator_recovery_eligible: true,
  authenticator_recovery_pending: false,
  reactivation_eligible: false,
  temporary_password_eligible: false,
  initial_activation_pending: false,
  initial_role_assignment_eligible: false,
  administrator_onboarding_status: "active",
};

async function page(overrides = {}) {
  let current = { ...account, ...overrides };

  vi.mocked(api.get).mockImplementation(async (url) => ({
    data: String(url).includes("overview")
      ? {
          total_accounts: 2,
          active_accounts: 2,
          inactive_accounts: 0,
          managed_accounts: 2,
          system_administrators: 2,
        }
      : String(url).includes("accounts")
        ? {
            count: 1,
            next: null,
            previous: null,
            results: [current],
          }
        : {},
  }));

  vi.mocked(api.post).mockImplementation(async (url) => {
    if (String(url).endsWith("/authenticator-recovery/")) {
      current = {
        ...current,
        authorization_revision: "9007199254740994",
        authenticator_recovery_eligible: false,
        authenticator_recovery_pending: true,
      };

      return {
        status: 200,
        data: {
          account_id: 2,
          authorization_revision: "9007199254740994",
          recovery_pending: true,
        },
      };
    }

    throw new Error("Unexpected synthetic POST");
  });

  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  clients.push(client);

  render(
    <QueryClientProvider client={client}>
      <AdministratorWorkspace
        username="synthetic-issuer"
        displayName="Synthetic Issuer"
        logout={vi.fn()}
      />
    </QueryClientProvider>,
  );

  fireEvent.click(
    screen.getByRole("button", { name: "Security" }),
  );

  fireEvent.click(
    screen.getByRole("button", { name: "Account recovery" }),
  );

  await screen.findByText("Synthetic Administrator");
}

async function openReview() {
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Recover authenticator",
    }),
  );

  await screen.findByRole("heading", {
    name: "Review authenticator recovery",
  });

  return screen.getByLabelText("Recovery justification")
    .closest("form")!;
}

function fillReview(form: HTMLFormElement) {
  fireEvent.change(
    screen.getByLabelText("Recovery justification"),
    { target: { value: reason } },
  );

  fireEvent.click(
    form.querySelector<HTMLInputElement>(
      'input[type="checkbox"]',
    )!,
  );

  fireEvent.change(
    screen.getByLabelText("Your authenticator code"),
    { target: { value: "123456" } },
  );
}

test("eligible administrator can open recovery review", async () => {
  await page();
  await openReview();

  expect(
    screen.getByLabelText("Recovery justification"),
  ).toBeTruthy();

  expect(api.post).not.toHaveBeenCalled();
});

test.each([
  { authenticator_recovery_eligible: false },
  { authenticator_recovery_pending: true },
  { username: "synthetic-issuer" },
  { protected: true },
  { managed: false },
  { authorization_revision: "invalid" },
  { authorization_revision: "9223372036854775806" },
])("ineligible account cannot initiate recovery: %j", async (overrides) => {
  await page(overrides);

  expect(
    screen.queryByRole("button", {
      name: "Recover authenticator",
    }),
  ).toBeNull();

  expect(api.post).not.toHaveBeenCalled();
});

test("incomplete review cannot submit recovery", async () => {
  await page();
  const form = await openReview();

  fireEvent.submit(form);

  expect(api.post).not.toHaveBeenCalled();
});

test("recovery submits exact reviewed revision and fresh code", async () => {
  await page();
  const form = await openReview();

  fillReview(form);
  fireEvent.submit(form);

  await waitFor(() => {
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  const [endpoint, payload] = vi.mocked(api.post).mock.calls[0];

  expect(endpoint).toBe(
    "administration/accounts/2/authenticator-recovery/",
  );

  expect(payload).toEqual({
    reason,
    code: "123456",
    expected_revision: "9007199254740993",
    review_confirmed: true,
  });

  await screen.findByText("Awaiting operator enrollment");

  expect(
    screen.queryByRole("button", {
      name: "Recover authenticator",
    }),
  ).toBeNull();
});

test("cancelling review clears sensitive input", async () => {
  await page();
  const form = await openReview();

  fillReview(form);

  fireEvent.click(
    screen.getByRole("button", { name: "Cancel" }),
  );

  const reopened = await openReview();

  expect(
    reopened.querySelector<HTMLTextAreaElement>("textarea")!.value,
  ).toBe("");

  expect(
    (
      screen.getByLabelText(
        "Your authenticator code",
      ) as HTMLInputElement
    ).value,
  ).toBe("");

  expect(api.post).not.toHaveBeenCalled();
});

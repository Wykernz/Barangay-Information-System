// @vitest-environment jsdom

import { afterEach, expect, test, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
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

const reason = "Identity and eligibility reviewed for return to duty.";
const password = "Synthetic-Reactivated-Credential-2026!";

async function page(overrides = {}) {
  vi.mocked(api.get).mockImplementation(async (url) => ({
    data: String(url).includes("overview")
      ? {
          total_accounts: 2,
          active_accounts: 1,
          inactive_accounts: 1,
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
                is_active: false,
                initial_activation_pending: false,
                inactive_reason: "deactivated",
                reactivation_eligible: true,
                managed: true,
                protected: false,
                authorization_revision: "1",
                temporary_password_eligible: false,
                initial_role_assignment_eligible: false,
                ...overrides,
              },
            ],
          }
        : {},
  }));

  vi.mocked(api.post).mockResolvedValue({
    data: {
      account_id: 2,
      temporary_password: password,
      expires_in_seconds: 86400,
    },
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

  fireEvent.click(screen.getByRole("button", { name: "Security" }));
  fireEvent.click(
    screen.getByRole("button", {
      name: "Account recovery",
    }),
  );

  await screen.findByText("Synthetic Staff");

  return client;
}

async function openReview() {
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Reactivate account",
    }),
  );
}

function fillReview() {
  fireEvent.change(screen.getByLabelText("Reason for reactivation"), {
    target: { value: reason },
  });

  fireEvent.click(screen.getByRole("checkbox"));

  fireEvent.change(screen.getByLabelText("Authenticator code"), {
    target: { value: "123456" },
  });
}

function submit() {
  fireEvent.click(
    screen.getByRole("button", {
      name: "Confirm reactivation",
    }),
  );
}

test("eligible inactive account offers controlled reactivation", async () => {
  await page();

  expect(screen.getByRole("cell", { name: "Deactivated" })).toBeTruthy();

  expect(
    screen.getByRole("button", {
      name: "Reactivate account",
    }),
  ).toBeTruthy();

  expect(
    screen.queryByRole("button", {
      name: "Issue temporary password",
    }),
  ).toBeNull();
});

test.each([
  { reactivation_eligible: false },
  { reactivation_eligible: undefined },
  { protected: true },
  { managed: false },
  { role: "system_admin" },
  { username: "synthetic-issuer" },
  { is_active: true },
  { initial_activation_pending: true },
])("ineligible account cannot open reactivation", async (overrides) => {
  await page(overrides);

  expect(
    screen.queryByRole("button", {
      name: "Reactivate account",
    }),
  ).toBeNull();

  expect(api.post).not.toHaveBeenCalled();
});

test("review requires reason, confirmation and authenticator code", async () => {
  await page();
  await openReview();

  const button = screen.getByRole("button", {
    name: "Confirm reactivation",
  });

  expect(button.matches(":disabled")).toBe(true);

  fillReview();

  expect(button.matches(":disabled")).toBe(false);

  expect(api.post).not.toHaveBeenCalled();
});

test("reactivation submits strict payload and discloses new credential", async () => {
  const client = await page();

  await openReview();
  fillReview();
  submit();

  await waitFor(() => {
    expect(api.post).toHaveBeenCalledWith(
      "administration/accounts/2/reactivate/",
      {
        reason,
        code: "123456",
        review_confirmed: true,
      },
      { signal: expect.any(AbortSignal) },
    );
  });

  await screen.findByText(password);

  expect(
    JSON.stringify(
      client
        .getQueryCache()
        .getAll()
        .map((q) => q.state.data),
    ),
  ).not.toContain(password);

  expect(JSON.stringify(localStorage)).not.toContain(password);
  expect(JSON.stringify(sessionStorage)).not.toContain(password);

  fireEvent.click(
    screen.getByRole("button", {
      name: "Dismiss credential",
    }),
  );

  expect(screen.queryByText(password)).toBeNull();
});

test("cancel clears review inputs", async () => {
  await page();
  await openReview();
  fillReview();

  fireEvent.click(
    screen.getByRole("button", {
      name: "Cancel",
    }),
  );

  await openReview();

  expect(
    (screen.getByLabelText("Authenticator code") as HTMLInputElement).value,
  ).toBe("");

  expect(
    (screen.getByLabelText("Reason for reactivation") as HTMLTextAreaElement)
      .value,
  ).toBe("");

  expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(
    false,
  );

  expect(api.post).not.toHaveBeenCalled();
});

test("failed reactivation clears authenticator code", async () => {
  await page();

  vi.mocked(api.post).mockRejectedValueOnce(new Error("Synthetic failure"));

  await openReview();
  fillReview();
  submit();

  await screen.findByRole("alert");

  expect(
    (screen.getByLabelText("Authenticator code") as HTMLInputElement).value,
  ).toBe("");

  expect(screen.queryByText(password)).toBeNull();
});

test("navigation clears an unfinished review", async () => {
  await page();
  await openReview();
  fillReview();

  fireEvent.click(
    screen.getByRole("button", {
      name: "Overview",
    }),
  );

  expect(screen.queryByLabelText("Authenticator code")).toBeNull();

  expect(api.post).not.toHaveBeenCalled();
});

test("search changes clear disclosed credentials", async () => {
  await page();
  await openReview();
  fillReview();
  submit();

  await screen.findByText(password);

  fireEvent.change(screen.getByLabelText("Search usernames"), {
    target: { value: "another-account" },
  });

  expect(screen.queryByText(password)).toBeNull();
});

test("reactivation review presents account identity and constrained authenticator input", async () => {
  await page();
  await openReview();

  const panel = screen
    .getByRole("heading", { name: "Review account reactivation" })
    .closest(".bims-admin-form-panel")!;

  expect(panel).toBeTruthy();

  const identity = panel.querySelector(".bims-admin-form-identity")!;
  expect(identity).toBeTruthy();
  expect(identity.textContent).toContain("Synthetic Staff");
  expect(identity.textContent).toContain("synthetic-staff");
  expect(identity.textContent).toContain("Current role");

  expect(panel.querySelector(".bims-admin-security-note")).toBeTruthy();

  const reasonField = screen.getByLabelText(
    "Reason for reactivation",
  ) as HTMLTextAreaElement;

  const mfa = screen.getByLabelText("Authenticator code") as HTMLInputElement;

  expect(reasonField.minLength).toBe(10);
  expect(reasonField.maxLength).toBe(500);
  expect(mfa.inputMode).toBe("numeric");
  expect(mfa.autocomplete).toBe("one-time-code");
  expect(mfa.maxLength).toBe(6);
  expect(mfa.pattern).toBe("[0-9]{6}");

  const submit = screen.getByRole("button", {
    name: "Confirm reactivation",
  });

  fillReview();
  expect(submit.matches(":disabled")).toBe(false);

  fireEvent.change(mfa, { target: { value: "12345" } });
  expect(submit.matches(":disabled")).toBe(true);

  expect(api.post).not.toHaveBeenCalled();
});

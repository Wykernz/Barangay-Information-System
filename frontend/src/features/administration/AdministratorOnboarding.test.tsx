// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  act,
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
  focusManager,
} from "@tanstack/react-query";
import { AxiosError } from "axios";
import { api } from "../../api";
import AdministratorWorkspace from "./AdministratorWorkspace";

vi.mock("../../api", () => ({
  api: { get: vi.fn(), post: vi.fn() },
}));

const clients: QueryClient[] = [];

beforeEach(() => {
  onlineManager.setOnline(true);
  focusManager.setFocused(true);
});

afterEach(() => {
  cleanup();
  clients.forEach((client) => client.clear());
  clients.length = 0;
  vi.restoreAllMocks();
  vi.resetAllMocks();

  // Reset shared query managers after offline and visibility tests.
  onlineManager.setOnline(true);
  focusManager.setFocused(undefined);
});

const identity = {
  id: 12,
  username: "synthetic-new-admin",
  display_name: "Synthetic New Administrator",
  role: "system_admin",
  managed: true,
  protected: false,
  is_active: false,
  initial_activation_pending: true,
  initial_role_assignment_eligible: false,
  temporary_password_eligible: false,
  authorization_revision: "9007199254740993",
  lifecycle_status: "system_administrator",
  administrator_onboarding_status: "credentials_pending",
  administrator_credential_eligible: true,
};

const temporary = "Synthetic-Admin-Once-Only-2026!";
const justification = "Approved administrator onboarding review.";
const code = "123456";

async function page(overrides: Partial<typeof identity> = {}) {
  const account = { ...identity, ...overrides };

  vi.mocked(api.get).mockImplementation(async (url) => ({
    data: String(url).includes("overview")
      ? {
          total_accounts: 2,
          active_accounts: 1,
          inactive_accounts: 1,
          managed_accounts: 2,
          system_administrators: 2,
        }
      : String(url).includes("accounts")
        ? {
            count: 1,
            next: null,
            previous: null,
            results: [account],
          }
        : {},
  }));

  vi.mocked(api.post).mockResolvedValue({
    data: {
      account_id: identity.id,
      temporary_password: temporary,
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

  fireEvent.click(screen.getByRole("button", { name: "Accounts" }));
  fireEvent.click(
    screen.getByRole("button", {
      name: "System administrators",
    }),
  );

  await screen.findByText(account.username);

  return client;
}

function fillReview(label: string) {
  fireEvent.change(screen.getByLabelText(label), {
    target: { value: justification },
  });

  fireEvent.change(screen.getByLabelText("Your authenticator code"), {
    target: { value: code },
  });
}

async function openIssuance(name = "Issue initial password") {
  const button = await screen.findByRole("button", { name });

  await waitFor(() => expect(button.matches(":disabled")).toBe(false));

  fireEvent.click(button);

  fillReview("Issuance justification");

  return screen.getByRole("button", {
    name: "Confirm password issuance",
  });
}

async function submitIssuance() {
  const submit = await openIssuance();

  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(submit);

  await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
}

test("administrator directory uses a dedicated server-side role filter", async () => {
  await page();

  await waitFor(() =>
    expect(api.get).toHaveBeenCalledWith("administration/accounts/", {
      signal: expect.any(AbortSignal),
      params: {
        search: "",
        page: 1,
        role: "system_admin",
        status: "",
      },
    }),
  );

  expect(screen.queryByLabelText("Filter by role")).toBeNull();

  expect(screen.queryByLabelText("Filter by status")).toBeNull();

  expect(screen.queryByRole("button", { name: "Add staff" })).toBeNull();

  expect(screen.queryByRole("button", { name: "Assign role" })).toBeNull();
});

test("administrator identity creation requires justification and MFA without issuing credentials", async () => {
  await page({
    administrator_onboarding_status: "mfa_enrollment_pending",
    administrator_credential_eligible: false,
  });

  vi.mocked(api.post).mockResolvedValueOnce({
    data: identity,
  });

  fireEvent.click(
    screen.getByRole("button", {
      name: "Add administrator",
    }),
  );

  expect(screen.queryByLabelText("Operational role")).toBeNull();

  fireEvent.change(screen.getByLabelText("Username"), {
    target: { value: identity.username },
  });

  fireEvent.change(screen.getByLabelText("Display name"), {
    target: { value: identity.display_name },
  });

  const submit = screen.getByRole("button", {
    name: "Create administrator",
  });

  expect(submit.matches(":disabled")).toBe(true);

  fillReview("Provisioning justification");

  expect(submit.matches(":disabled")).toBe(false);

  fireEvent.click(submit);

  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      "administration/accounts/administrator-identity/",
      {
        username: identity.username,
        display_name: identity.display_name,
        reason: justification,
        code,
      },
      { signal: expect.any(AbortSignal) },
    ),
  );

  await screen.findByText(/Administrator identity created\./);

  expect(api.post).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(temporary)).toBeNull();
  expect(screen.queryByLabelText("Your authenticator code")).toBeNull();
});

test("pending MFA enrollment cannot issue an initial password", async () => {
  await page({
    administrator_onboarding_status: "mfa_enrollment_pending",
    administrator_credential_eligible: false,
  });

  expect(screen.getByText("Trusted operator enrollment required")).toBeTruthy();

  expect(
    screen.queryByRole("button", {
      name: "Issue initial password",
    }),
  ).toBeNull();

  expect(api.post).not.toHaveBeenCalled();
});

test.each([
  { protected: true },
  { managed: false },
  { username: "synthetic-issuer" },
  { administrator_credential_eligible: false },
  { administrator_onboarding_status: "active" },
  { administrator_onboarding_status: "deactivated" },
  { administrator_onboarding_status: "review_required" },
  { administrator_onboarding_status: "password_change_required" },
  { authorization_revision: "0" },
  { authorization_revision: "01" },
  { authorization_revision: "9223372036854775808" },
])(
  "ineligible administrator cannot issue credentials: %j",
  async (overrides) => {
    await page(overrides);

    expect(
      screen.queryByRole("button", {
        name: "Issue initial password",
      }),
    ).toBeNull();

    expect(
      screen.queryByRole("button", {
        name: "Reissue temporary password",
      }),
    ).toBeNull();

    expect(api.post).not.toHaveBeenCalled();
  },
);

test("initial issuance requires explicit review and preserves exact revision precision", async () => {
  await page();

  const submit = await openIssuance();

  expect(submit.matches(":disabled")).toBe(true);
  expect(api.post).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("checkbox"));

  expect(submit.matches(":disabled")).toBe(false);

  fireEvent.click(submit);

  await screen.findByText(temporary);

  expect(
    screen.getByText(/Temporary password issued for synthetic-new-admin/),
  ).toBeTruthy();

  expect(screen.queryByRole("alert")).toBeNull();

  expect(api.post).toHaveBeenCalledWith(
    "administration/accounts/12/administrator-credentials/",
    {
      reason: justification,
      code,
      expected_revision: "9007199254740993",
    },
    { signal: expect.any(AbortSignal) },
  );

  expect(api.post).toHaveBeenCalledTimes(1);
});

test("expired credentials use the dedicated reissuance flow", async () => {
  await page({
    is_active: true,
    initial_activation_pending: false,
    administrator_onboarding_status: "temporary_expired",
  });

  const submit = await openIssuance("Reissue temporary password");

  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(submit);

  await screen.findByText(temporary);

  expect(api.post).toHaveBeenCalledWith(
    "administration/accounts/12/administrator-credentials/",
    {
      reason: justification,
      code,
      expected_revision: identity.authorization_revision,
    },
    { signal: expect.any(AbortSignal) },
  );
});

test("stale revision requires a fresh deliberate review", async () => {
  await page();

  vi.mocked(api.post).mockRejectedValueOnce(
    new AxiosError("Conflict", undefined, undefined, undefined, {
      status: 409,
      statusText: "Conflict",
      data: {},
      headers: {},
      config: {} as never,
    }),
  );

  await submitIssuance();

  await screen.findByText(
    "Administrator state changed. Review the refreshed account before issuing credentials.",
  );

  expect(screen.queryByText(temporary)).toBeNull();

  expect(screen.queryByLabelText("Your authenticator code")).toBeNull();

  const button = await screen.findByRole("button", {
    name: "Issue initial password",
  });

  await waitFor(() => expect(button.matches(":disabled")).toBe(false));

  fireEvent.click(button);

  expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(
    false,
  );

  expect(
    (screen.getByLabelText("Your authenticator code") as HTMLInputElement)
      .value,
  ).toBe("");

  expect(
    (screen.getByLabelText("Issuance justification") as HTMLTextAreaElement)
      .value,
  ).toBe("");

  expect(api.post).toHaveBeenCalledTimes(1);
});

test("administrator password disclosure is not stored in query cache or browser storage", async () => {
  const client = await page();

  await submitIssuance();
  await screen.findByText(temporary);

  expect(
    JSON.stringify(
      client
        .getQueryCache()
        .getAll()
        .map((query) => query.state.data),
    ),
  ).not.toContain(temporary);

  expect(JSON.stringify(localStorage)).not.toContain(temporary);

  expect(JSON.stringify(sessionStorage)).not.toContain(temporary);

  fireEvent.click(
    screen.getByRole("button", {
      name: "Dismiss credential",
    }),
  );

  expect(screen.queryByText(temporary)).toBeNull();
});

test.each(["navigation", "offline", "background"])(
  "administrator credential clears on %s",
  async (event) => {
    await page();

    await submitIssuance();
    await screen.findByText(temporary);

    if (event === "navigation") {
      fireEvent.click(screen.getByRole("button", { name: "Overview" }));
    } else if (event === "offline") {
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);

      fireEvent(window, new Event("offline"));
    } else {
      vi.spyOn(document, "hidden", "get").mockReturnValue(true);

      fireEvent(document, new Event("visibilitychange"));
    }

    await waitFor(() => expect(screen.queryByText(temporary)).toBeNull());
  },
);

test("delayed administrator credential is discarded after navigation", async () => {
  await page();

  let resolveResponse!: (value: {
    data: {
      account_id: number;
      temporary_password: string;
      expires_in_seconds: number;
    };
  }) => void;

  const response = new Promise<{
    data: {
      account_id: number;
      temporary_password: string;
      expires_in_seconds: number;
    };
  }>((resolve) => {
    resolveResponse = resolve;
  });

  vi.mocked(api.post).mockReturnValueOnce(response);

  await submitIssuance();

  const signal = vi.mocked(api.post).mock.calls[0][2]?.signal;

  fireEvent.click(screen.getByRole("button", { name: "Overview" }));

  await act(async () => {
    resolveResponse({
      data: {
        account_id: identity.id,
        temporary_password: temporary,
        expires_in_seconds: 86400,
      },
    });

    await response;
  });

  expect(signal?.aborted).toBe(true);
  expect(screen.queryByText(temporary)).toBeNull();
});

test.each([
  { expires_in_seconds: 86400 },
  { temporary_password: "", expires_in_seconds: 86400 },
  { temporary_password: temporary, expires_in_seconds: 0 },
  { temporary_password: temporary, expires_in_seconds: -1 },
  { temporary_password: temporary, expires_in_seconds: 1.5 },
  { temporary_password: temporary, expires_in_seconds: "86400" },
  { temporary_password: temporary },
])(
  "malformed administrator credential response is not disclosed: %j",
  async (data) => {
    const client = await page();

    vi.mocked(api.post).mockResolvedValueOnce({ data });

    await submitIssuance();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(
      "The credential response could not be verified. The password may already have been issued. Refresh and review the account before taking further action.",
    );

    expect(screen.queryByText(/Temporary password issued for/)).toBeNull();

    expect(api.post).toHaveBeenCalledTimes(1);

    await waitFor(() =>
      expect(
        screen
          .getByRole("button", {
            name: "Issue initial password",
          })
          .matches(":disabled"),
      ).toBe(false),
    );

    expect(screen.queryByText(temporary)).toBeNull();

    expect(
      screen.queryByRole("button", {
        name: "Dismiss credential",
      }),
    ).toBeNull();

    expect(
      JSON.stringify(
        client
          .getQueryCache()
          .getAll()
          .map((query) => query.state.data),
      ),
    ).not.toContain(temporary);
  },
);

test("leaving an unfinished administrator issuance review does not issue credentials", async () => {
  await page();

  await openIssuance();

  fireEvent.click(screen.getByRole("checkbox"));

  fireEvent.click(screen.getByRole("button", { name: "Overview" }));

  expect(api.post).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Accounts" }));
  fireEvent.click(
    screen.getByRole("button", {
      name: "System administrators",
    }),
  );

  const button = await screen.findByRole("button", {
    name: "Issue initial password",
  });

  await waitFor(() => expect(button.matches(":disabled")).toBe(false));

  fireEvent.click(button);

  expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(
    false,
  );

  expect(
    (screen.getByLabelText("Your authenticator code") as HTMLInputElement)
      .value,
  ).toBe("");

  expect(
    (screen.getByLabelText("Issuance justification") as HTMLTextAreaElement)
      .value,
  ).toBe("");

  expect(api.post).not.toHaveBeenCalled();
});

test.each(["signout", "offline", "background", "leave-and-return"])(
  "pending administrator disclosure is discarded on %s",
  async (event) => {
    await page();

    let resolveResponse!: (value: {
      data: {
        account_id: number;
        temporary_password: string;
        expires_in_seconds: number;
      };
    }) => void;

    const response = new Promise<{
      data: {
        account_id: number;
        temporary_password: string;
        expires_in_seconds: number;
      };
    }>((resolve) => {
      resolveResponse = resolve;
    });

    vi.mocked(api.post).mockReturnValueOnce(response);

    await submitIssuance();

    const signal = vi.mocked(api.post).mock.calls[0][2]?.signal;

    if (event === "signout") {
      fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    } else if (event === "offline") {
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
      fireEvent(window, new Event("offline"));
    } else if (event === "background") {
      vi.spyOn(document, "hidden", "get").mockReturnValue(true);
      fireEvent(document, new Event("visibilitychange"));
    } else {
      fireEvent.click(screen.getByRole("button", { name: "Overview" }));
      fireEvent.click(screen.getByRole("button", { name: "Accounts" }));
      fireEvent.click(
        screen.getByRole("button", {
          name: "System administrators",
        }),
      );
    }

    await act(async () => {
      resolveResponse({
        data: {
          account_id: identity.id,
          temporary_password: temporary,
          expires_in_seconds: 86400,
        },
      });
      await response;
    });

    expect(signal?.aborted).toBe(true);
    expect(screen.queryByText(temporary)).toBeNull();

    expect(
      screen.queryByRole("button", {
        name: "Dismiss credential",
      }),
    ).toBeNull();
  },
);

test.each([
  { reason: "short", mfa: "123456" },
  { reason: "          ", mfa: "123456" },
  { reason: justification, mfa: "12345" },
  { reason: justification, mfa: "" },
])(
  "invalid administrator issuance review cannot submit: %j",
  async ({ reason, mfa }) => {
    await page();

    const submit = await openIssuance();

    fireEvent.change(screen.getByLabelText("Issuance justification"), {
      target: { value: reason },
    });

    fireEvent.change(screen.getByLabelText("Your authenticator code"), {
      target: { value: mfa },
    });

    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(submit);

    expect(api.post).not.toHaveBeenCalled();
  },
);

test("administrator creation explains privileged identity provisioning", async () => {
  await page();

  fireEvent.click(screen.getByRole("button", { name: "Add administrator" }));

  const mfa = screen.getByLabelText(
    "Your authenticator code",
  ) as HTMLInputElement;

  const form = mfa.closest("form")!;
  expect(form).toBeTruthy();

  expect(form.textContent).toContain(
    "Create a privileged identity without issuing a password.",
  );

  expect(withinFormField(form, "Username")).toBeTruthy();
  expect(withinFormField(form, "Display name")).toBeTruthy();

  expect(mfa.type).toBe("password");
  expect(mfa.inputMode).toBe("numeric");
  expect(mfa.autocomplete).toBe("one-time-code");
  expect(mfa.maxLength).toBe(6);

  expect(screen.queryByLabelText("Operational role")).toBeNull();
  expect(
    screen
      .getByRole("button", { name: "Create administrator" })
      .matches(":disabled"),
  ).toBe(true);

  expect(api.post).not.toHaveBeenCalled();
});

function withinFormField(form: HTMLFormElement, label: string) {
  const field = screen.getByLabelText(label);
  expect(form.contains(field)).toBe(true);
  return field;
}

test("administrator issuance identifies the target and preserves explicit review", async () => {
  await page();

  const submit = await openIssuance();

  const mfa = screen.getByLabelText(
    "Your authenticator code",
  ) as HTMLInputElement;

  const form = mfa.closest("form")!;
  expect(form).toBeTruthy();

  const account = form.querySelector(".bims-admin-form-identity")!;
  expect(account).toBeTruthy();

  expect(account.textContent).toContain(identity.display_name);
  expect(account.textContent).toContain(identity.username);
  expect(account.textContent).toContain("System Administrator");

  expect(form.textContent).toContain(
    "Existing authenticator enrollment is preserved.",
  );

  expect(mfa.type).toBe("password");
  expect(mfa.inputMode).toBe("numeric");
  expect(mfa.autocomplete).toBe("one-time-code");
  expect(mfa.maxLength).toBe(6);
  expect(mfa.pattern).toBe("[0-9]{6}");

  expect(submit.matches(":disabled")).toBe(true);

  fireEvent.click(screen.getByRole("checkbox"));
  expect(submit.matches(":disabled")).toBe(false);

  fireEvent.change(mfa, { target: { value: "12345" } });
  expect(submit.matches(":disabled")).toBe(true);

  expect(api.post).not.toHaveBeenCalled();
});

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
import { AxiosError } from "axios";
import { api } from "../../api";
import AdministratorGate from "./AdministratorGate";

vi.mock("../../api", () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

vi.mock("./AdministratorWorkspace", () => ({
  default: () => <h1>Protected administrator workspace</h1>,
}));

const clients: QueryClient[] = [];

afterEach(() => {
  cleanup();
  clients.forEach((client) => client.clear());
  clients.length = 0;
  vi.resetAllMocks();
});

function page(passwordChangeRequired = false) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });

  clients.push(client);

  const logout = vi.fn();

  const view = render(
    <QueryClientProvider client={client}>
      <AdministratorGate
        username="synthetic-admin"
        displayName="Synthetic Administrator"
        logout={logout}
        passwordChangeRequired={passwordChangeRequired}
      />
    </QueryClientProvider>,
  );

  return { client, logout, ...view };
}

function status(
  enrolled: boolean,
  verified: boolean,
  challenge_valid = !verified,
) {
  vi.mocked(api.get).mockResolvedValue({
    data: { enrolled, verified, challenge_valid },
  });
}

function workspace() {
  return screen.queryByRole("heading", {
    name: "Protected administrator workspace",
  });
}

async function enterCode() {
  const input = await screen.findByLabelText("Authenticator code");

  fireEvent.change(input, {
    target: { value: "123456" },
  });

  fireEvent.click(
    screen.getByRole("button", {
      name: "Verify and continue",
    }),
  );
}

test("unverified administrator cannot open the workspace", async () => {
  status(true, false);
  page();

  await screen.findByLabelText("Authenticator code");

  expect(workspace()).toBeNull();
  expect(api.post).not.toHaveBeenCalled();
});

test("missing enrollment blocks administrator access", async () => {
  status(false, false);
  page();

  await screen.findByText(/Your authenticator has not been configured/);

  expect(workspace()).toBeNull();
  expect(screen.queryByLabelText("Authenticator code")).toBeNull();
});

test("server-confirmed verification opens the workspace", async () => {
  status(true, true);
  page();

  await screen.findByRole("heading", {
    name: "Protected administrator workspace",
  });

  expect(api.post).not.toHaveBeenCalled();
});

test("verified restricted administrator must change password before workspace", async () => {
  status(true, true);
  page(true);
  await screen.findByRole("heading", {
    name: "Change your temporary password",
  });
  expect(workspace()).toBeNull();
});

test("restricted administrator must still verify MFA first", async () => {
  status(true, false);
  page(true);
  await screen.findByLabelText("Authenticator code");
  expect(
    screen.queryByRole("heading", { name: "Change your temporary password" }),
  ).toBeNull();
  expect(workspace()).toBeNull();
});

test("malformed status fails closed", async () => {
  vi.mocked(api.get).mockResolvedValue({
    data: { enrolled: true, verified: "true" },
  });

  page();

  await screen.findByRole("alert");

  expect(workspace()).toBeNull();
});

test("status service outage fails closed", async () => {
  vi.mocked(api.get).mockRejectedValue(new Error("Synthetic outage"));

  page();

  await screen.findByRole("alert");

  expect(workspace()).toBeNull();
});

test("successful verification requires server status confirmation", async () => {
  vi.mocked(api.get)
    .mockResolvedValueOnce({
      data: { enrolled: true, verified: false, challenge_valid: true },
    })
    .mockResolvedValueOnce({ data: {} })
    .mockResolvedValue({
      data: { enrolled: true, verified: true, challenge_valid: false },
    });

  vi.mocked(api.post).mockResolvedValue({ data: {} });

  page();
  await enterCode();

  await screen.findByRole("heading", {
    name: "Protected administrator workspace",
  });

  expect(api.post).toHaveBeenCalledWith(
    "administration/mfa/verify/",
    { code: "123456" },
    { signal: expect.any(AbortSignal) },
  );

  expect(api.get).toHaveBeenCalledWith("auth/csrf/", {
    signal: expect.any(AbortSignal),
  });
});

test("successful POST without verified status cannot open workspace", async () => {
  status(true, false);

  vi.mocked(api.post).mockResolvedValue({ data: {} });

  page();
  await enterCode();

  await screen.findByText(/Verification could not be confirmed/);

  expect(workspace()).toBeNull();
});

test.each([
  [403, /Verification failed/],
  [429, /Too many attempts/],
  [401, /Your session expired/],
  [503, /Verification is temporarily unavailable/],
] as const)(
  "verification HTTP %s denies workspace access",
  async (httpStatus, message) => {
    status(true, false);

    const error = new AxiosError("Synthetic denial");

    error.response = {
      status: httpStatus,
    } as NonNullable<AxiosError["response"]>;

    vi.mocked(api.post).mockRejectedValue(error);

    page();
    await enterCode();

    await screen.findByText(message);

    expect(workspace()).toBeNull();

    expect(
      (screen.getByLabelText("Authenticator code") as HTMLInputElement).value,
    ).toBe("");
  },
);

test("incomplete code cannot be submitted", async () => {
  status(true, false);
  page();

  const input = await screen.findByLabelText("Authenticator code");

  fireEvent.change(input, {
    target: { value: "12abc3" },
  });

  expect((input as HTMLInputElement).value).toBe("123");

  expect(
    (
      screen.getByRole("button", {
        name: "Verify and continue",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);

  expect(api.post).not.toHaveBeenCalled();
});

test("background revalidation preserves verified workspace", async () => {
  status(true, true);

  const { client } = page();

  const heading = await screen.findByRole("heading", {
    name: "Protected administrator workspace",
  });

  let finish!: () => void;

  vi.mocked(api.get).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = () =>
          resolve({
            data: { enrolled: true, verified: true, challenge_valid: false },
          });
      }),
  );

  act(() => {
    void client.invalidateQueries({
      queryKey: ["administrator-mfa"],
    });
  });

  await waitFor(() => expect(finish).toBeDefined());

  expect(workspace()).toBe(heading);

  await act(async () => finish());

  expect(workspace()).toBe(heading);
});

test("server revocation removes the administrator workspace", async () => {
  status(true, true);

  const { client } = page();

  await screen.findByRole("heading", {
    name: "Protected administrator workspace",
  });

  status(true, false);

  await act(async () => {
    await client.invalidateQueries({
      queryKey: ["administrator-mfa"],
    });
  });

  await screen.findByLabelText("Authenticator code");

  expect(workspace()).toBeNull();
});

test("sign-out cancels pending CSRF preparation", async () => {
  status(true, false);

  const { logout } = page();

  await screen.findByLabelText("Authenticator code");

  let finish!: () => void;
  let signal!: AbortSignal;

  vi.mocked(api.get).mockImplementation(
    (_url, config) =>
      new Promise((resolve, reject) => {
        signal = config?.signal as AbortSignal;

        signal.addEventListener("abort", () => reject(new Error("Canceled")), {
          once: true,
        });

        finish = () => resolve({ data: {} });
      }),
  );

  await enterCode();

  await waitFor(() => expect(finish).toBeDefined());

  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

  expect(signal.aborted).toBe(true);
  expect(logout).toHaveBeenCalledOnce();

  await act(async () => finish());

  expect(api.post).not.toHaveBeenCalled();
  expect(workspace()).toBeNull();
});

test("expired challenge requires a fresh sign-in", async () => {
  status(true, false, false);
  const { logout } = page();

  await screen.findByRole("heading", {
    name: "Your session has expired",
  });

  expect(workspace()).toBeNull();
  expect(screen.queryByLabelText("Authenticator code")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Return to sign in" }));

  expect(logout).toHaveBeenCalledOnce();
  expect(api.post).not.toHaveBeenCalled();
});

test("expired verified access removes private administrator cache", async () => {
  status(true, true);
  const { client } = page();

  await screen.findByRole("heading", {
    name: "Protected administrator workspace",
  });

  const key = ["administration", "synthetic-admin", "accounts"];

  client.setQueryData(key, {
    results: [{ username: "synthetic-private-account" }],
  });

  status(true, false, false);

  await act(async () => {
    await client.invalidateQueries({
      queryKey: ["administrator-mfa"],
    });
  });

  await screen.findByRole("heading", {
    name: "Your session has expired",
  });

  expect(workspace()).toBeNull();

  await waitFor(() => {
    expect(client.getQueryData(key)).toBeUndefined();
  });
});

test("status failure after verification removes private cache", async () => {
  status(true, true);
  const { client } = page();

  await screen.findByRole("heading", {
    name: "Protected administrator workspace",
  });

  const key = ["administration", "synthetic-admin", "overview"];

  client.setQueryData(key, { total_accounts: 10 });

  vi.mocked(api.get).mockRejectedValue(
    new Error("Synthetic connection failure"),
  );

  await act(async () => {
    await client.invalidateQueries({
      queryKey: ["administrator-mfa"],
    });
  });

  await screen.findByRole("alert");

  expect(workspace()).toBeNull();

  await waitFor(() => {
    expect(client.getQueryData(key)).toBeUndefined();
  });
});

test("missing challenge status fails closed", async () => {
  vi.mocked(api.get).mockResolvedValue({
    data: { enrolled: true, verified: true },
  });

  page();

  await screen.findByRole("alert");
  expect(workspace()).toBeNull();
});

test("contradictory verification status fails closed", async () => {
  status(true, true, true);
  page();

  await screen.findByRole("alert");
  expect(workspace()).toBeNull();
});

test("verified status without enrollment fails closed", async () => {
  status(false, true, false);
  page();

  await screen.findByRole("alert");
  expect(workspace()).toBeNull();
});

test("unmount removes administrator query cache", async () => {
  status(true, true);
  const { client, unmount } = page();

  await screen.findByRole("heading", {
    name: "Protected administrator workspace",
  });

  const key = ["administration", "synthetic-admin", "accounts"];

  client.setQueryData(key, { results: [] });

  unmount();

  expect(client.getQueryData(key)).toBeUndefined();
});

test("reconnection requires fresh authorization before reopening workspace", async () => {
  status(true, true);
  const { client } = page();

  await screen.findByRole("heading", {
    name: "Protected administrator workspace",
  });

  const key = ["administration", "synthetic-admin", "accounts"];

  client.setQueryData(key, { results: [] });

  const online = vi.spyOn(navigator, "onLine", "get");

  try {
    online.mockReturnValue(false);

    act(() => {
      window.dispatchEvent(new Event("offline"));
    });

    expect(workspace()).toBeNull();

    await waitFor(() => {
      expect(client.getQueryData(key)).toBeUndefined();
    });

    let finish!: () => void;

    vi.mocked(api.get).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () =>
            resolve({
              data: {
                enrolled: true,
                verified: false,
                challenge_valid: false,
              },
            });
        }),
    );

    online.mockReturnValue(true);

    act(() => {
      window.dispatchEvent(new Event("online"));
    });

    await waitFor(() => expect(finish).toBeDefined());

    expect(workspace()).toBeNull();

    await act(async () => finish());

    await screen.findByRole("heading", {
      name: "Your session has expired",
    });

    expect(workspace()).toBeNull();
  } finally {
    online.mockRestore();
  }
});

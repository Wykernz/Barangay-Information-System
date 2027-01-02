// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { AxiosError } from "axios";
import { getSession, signIn } from "./api";
import { announceLifecycleChange } from "./pwa/lifecycle";
import App from "./App";

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    getSession: vi.fn(),
    signIn: vi.fn(),
  };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
});

function renderApp() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Login HTTP 429 Retry-After cooldown", () => {
  test("shows countdown, preserves input draft, disables submit, and never auto-submits at zero", async () => {
    vi.mocked(getSession).mockResolvedValue(null);
    vi.mocked(signIn).mockRejectedValueOnce(
      new AxiosError(
        "Too Many Requests",
        "ERR_BAD_REQUEST",
        undefined,
        undefined,
        {
          status: 429,
          data: { detail: "Try again later." },
          statusText: "Too Many Requests",
          headers: { "retry-after": "3" },
          config: { headers: {} } as never,
        },
      ),
    );

    renderApp();
    await screen.findByText("Sign in to your workspace");
    vi.useFakeTimers();

    const username = screen.getByLabelText("Username") as HTMLInputElement;
    const password = screen.getByLabelText("Password") as HTMLInputElement;
    const submit = screen.getByRole("button", {
      name: "Sign in",
    }) as HTMLButtonElement;

    fireEvent.change(username, { target: { value: "synthetic-staff" } });
    fireEvent.change(password, { target: { value: "synthetic-pass" } });

    await act(async () => {
      fireEvent.click(submit);
      await Promise.resolve();
    });

    expect(signIn).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert").textContent).toContain("Wait 3 seconds");
    expect(submit.disabled).toBe(true);
    expect(username.value).toBe("synthetic-staff");
    expect(password.value).toBe("synthetic-pass");

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByRole("alert").textContent).toContain("Wait 2 seconds");
    expect(submit.disabled).toBe(true);

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(submit.disabled).toBe(false);
    expect(signIn).toHaveBeenCalledTimes(1);
  });

  test("clears cooldown immediately on session lifecycle change", async () => {
    vi.mocked(getSession).mockResolvedValue(null);
    vi.mocked(signIn).mockRejectedValueOnce(
      new AxiosError(
        "Too Many Requests",
        "ERR_BAD_REQUEST",
        undefined,
        undefined,
        {
          status: 429,
          data: {},
          statusText: "Too Many Requests",
          headers: { "retry-after": "30" },
          config: { headers: {} } as never,
        },
      ),
    );

    renderApp();
    await screen.findByText("Sign in to your workspace");
    vi.useFakeTimers();

    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "synthetic-staff" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "synthetic-pass" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
      await Promise.resolve();
    });

    const submit = screen.getByRole("button", {
      name: "Sign in",
    }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);

    act(() => {
      announceLifecycleChange("session");
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    vi.useRealTimers();
    const freshSubmit = (await screen.findByRole("button", {
      name: "Sign in",
    })) as HTMLButtonElement;
    expect(freshSubmit.disabled).toBe(false);
    expect(screen.queryByText(/Wait 30 seconds/)).toBeNull();
  });
});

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
import PasswordChange from "./PasswordChange";

vi.mock("../../api", () => ({ api: { get: vi.fn(), post: vi.fn() } }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function page() {
  const logout = vi.fn();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <PasswordChange logout={logout} />
    </QueryClientProvider>,
  );
  const current = screen.getByLabelText("Current password") as HTMLInputElement;
  const password = screen.getByLabelText("New password") as HTMLInputElement;
  const confirmation = screen.getByLabelText(
    "Confirm new password",
  ) as HTMLInputElement;
  fireEvent.change(current, { target: { value: "Synthetic-Temporary-2026!" } });
  fireEvent.change(password, {
    target: { value: "Synthetic-Permanent-2026!" },
  });
  fireEvent.change(confirmation, {
    target: { value: "Synthetic-Permanent-2026!" },
  });
  return { current, password, confirmation, logout, client };
}

test("mismatch is accessible and makes no API request", () => {
  const { confirmation } = page();
  fireEvent.change(confirmation, { target: { value: "different" } });
  fireEvent.click(screen.getByRole("button", { name: "Change password" }));
  expect(screen.getByRole("alert").textContent).toBe("Passwords do not match.");
  expect(api.post).not.toHaveBeenCalled();
});

test("successful change clears password fields and private query data", async () => {
  vi.mocked(api.get).mockResolvedValue({ data: {} });
  vi.mocked(api.post).mockResolvedValue({ data: {} });
  const { current, password, confirmation, client } = page();
  client.setQueryData(["private-synthetic"], "private");
  fireEvent.click(screen.getByRole("button", { name: "Change password" }));
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      "auth/password-change/",
      {
        current_password: "Synthetic-Temporary-2026!",
        new_password: "Synthetic-Permanent-2026!",
        confirmation: "Synthetic-Permanent-2026!",
      },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    ),
  );
  await waitFor(() => expect(password.value).toBe(""));
  expect(current.value).toBe("");
  expect(confirmation.value).toBe("");
  expect(client.getQueryData(["private-synthetic"])).toBeUndefined();
});

test("server validation failure clears secrets and shows accessible error", async () => {
  vi.mocked(api.get).mockResolvedValue({ data: {} });
  vi.mocked(api.post).mockRejectedValue(new Error("synthetic failure"));
  const { current, password } = page();
  fireEvent.click(screen.getByRole("button", { name: "Change password" }));
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(current.value).toBe("");
  expect(password.value).toBe("");
});

test("logout clears form secrets", () => {
  const { current, password, logout } = page();
  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
  expect(current.value).toBe("");
  expect(password.value).toBe("");
  expect(logout).toHaveBeenCalledOnce();
});

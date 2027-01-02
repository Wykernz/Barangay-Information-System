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
import { AxiosError } from "axios";
import { MemoryRouter } from "react-router-dom";
import { api } from "../api";
import Reports from "./Reports";

vi.mock("../api", () => ({ api: { get: vi.fn(), post: vi.fn() } }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

test("reports use database aggregates and explain unavailable sources", async () => {
  vi.mocked(api.get).mockResolvedValue({
    data: {
      as_of: "2026-11-22",
      registered_persons: 10,
      verified_residents: 6,
      active_households: 4,
      housing_units: 3,
      occupied_units: 2,
      mapped_units: null,
    },
  });
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter>
        <Reports />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByText("Registered persons")).toBeTruthy();
  expect(
    screen.getByText(/Recorded locations may be unverified or rejected/),
  ).toBeTruthy();
  expect(
    screen.getByText("Housing units with recorded locations"),
  ).toBeTruthy();
  expect(screen.getAllByText("Unavailable").length).toBeGreaterThanOrEqual(1);
  expect(api.get).toHaveBeenCalledWith("overview/", {
    signal: expect.any(AbortSignal),
  });
});

test("a denied refresh hides cached aggregates and disables export until recovery", async () => {
  const response = {
    data: {
      as_of: "2026-12-09",
      registered_persons: 60,
      verified_residents: 0,
      active_households: 15,
      housing_units: 12,
      occupied_units: 12,
      mapped_units: 0,
    },
  };
  vi.mocked(api.get)
    .mockResolvedValueOnce(response)
    .mockRejectedValueOnce(new Error("synthetic denial"))
    .mockResolvedValue(response);
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter>
        <Reports />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByRole("heading", { name: "Operational summary" });
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await screen.findByRole("alert");
  expect(
    screen.queryByRole("heading", { name: "Operational summary" }),
  ).toBeNull();
  expect(
    (
      screen.getByRole("button", {
        name: "Download summary CSV",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await screen.findByRole("heading", { name: "Operational summary" });
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
});

test("download uses server-audited POST export and handles 429 cleanly", async () => {
  vi.mocked(api.get).mockImplementation(async (url) => {
    if (url === "overview/") {
      return {
        data: {
          as_of: "2027-01-02",
          registered_persons: 10,
          verified_residents: 6,
          active_households: 4,
          registered_families: 5,
          housing_units: 3,
          occupied_units: 2,
          mapped_units: 2,
          appointments_summary: {
            total: 4,
            scheduled: 2,
            approved: 1,
            completed: 1,
            cancelled: 0,
            rejected: 0,
            no_show: 0,
          },
          cases_summary: null,
        },
      };
    }
    if (url === "auth/csrf/") {
      return { data: { csrfToken: "synthetic-csrf" } };
    }
    throw new Error(`Unexpected GET: ${url}`);
  });
  vi.mocked(api.post).mockRejectedValueOnce(
    new AxiosError(
      "Too Many Requests",
      "ERR_BAD_REQUEST",
      undefined,
      undefined,
      {
        status: 429,
        data: {},
        statusText: "Too Many Requests",
        headers: { "retry-after": "14" },
        config: { headers: {} } as never,
      },
    ),
  );

  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter>
        <Reports />
      </MemoryRouter>
    </QueryClientProvider>,
  );

  await screen.findByText("Appointments (total)");
  fireEvent.click(screen.getByRole("button", { name: "Download summary CSV" }));

  await waitFor(() => {
    expect(api.get).toHaveBeenCalledWith("auth/csrf/");
    expect(api.post).toHaveBeenCalledWith(
      "reports/summary-export/",
      {},
      { responseType: "blob" },
    );
  });
  await screen.findByText(/Wait 14 seconds before trying again\./);
});

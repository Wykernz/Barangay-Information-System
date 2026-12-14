// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import {
  cleanup,
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { api } from "../../api";
import ActivityLog from "./ActivityLog";

vi.mock("../../api", () => ({ api: { get: vi.fn() } }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

test("activity log renders paginated audit fields only and applies filters", async () => {
  vi.mocked(api.get).mockResolvedValue({
    data: {
      count: 1,
      next: null,
      previous: null,
      results: [
        {
          id: "event-1",
          occurred_at: "2026-11-22T00:00:00Z",
          actor: 5,
          actor_username: "staff-one",
          action: "households.household.create",
          target_type: "households.household",
          target_id: "record-1",
        },
      ],
    },
  });
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ActivityLog />
    </QueryClientProvider>,
  );
  expect(await screen.findByText("households.household.create")).toBeTruthy();
  expect(screen.getByText("record-1")).toBeTruthy();
  expect(api.get).toHaveBeenCalledWith("audit/events/", {
    params: { page: 1 },
    signal: expect.any(AbortSignal),
  });
  fireEvent.change(screen.getByLabelText("Staff username"), {
    target: { value: "staff-one" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
  await waitFor(() =>
    expect(api.get).toHaveBeenLastCalledWith("audit/events/", {
      params: { staff: "staff-one", page: 1 },
      signal: expect.any(AbortSignal),
    }),
  );
});

const targetId = "00000000-0000-4000-8000-000000000001";
const event = {
  id: "synthetic-event",
  occurred_at: "2026-12-10T00:00:00Z",
  actor: 1,
  actor_username: "synthetic-staff",
  action: "households.household.update",
  target_type: "households.household",
  target_id: targetId,
};
const response = {
  data: { count: 1, next: null, previous: null, results: [event] },
};
function page() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: { queries: { retry: false, gcTime: 0 } },
        })
      }
    >
      <MemoryRouter>
        <ActivityLog />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

test("a failed refresh removes cached events until a successful retry", async () => {
  vi.mocked(api.get)
    .mockResolvedValueOnce(response)
    .mockRejectedValueOnce(new Error("synthetic denied refresh"))
    .mockResolvedValue(response);
  page();
  await screen.findByText(event.action);
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await screen.findByRole("alert");
  expect(screen.queryByText(event.action)).toBeNull();
  expect(screen.queryByRole("heading", { name: "Recorded events" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText(event.action)).toBeTruthy();
});

test("invalid dates do not reach the server and Clear filters resets draft and validation", async () => {
  vi.mocked(api.get).mockResolvedValue(response);
  page();
  await screen.findByText(event.action);
  fireEvent.change(screen.getByLabelText("From"), {
    target: { value: "2026-12-10" },
  });
  fireEvent.change(screen.getByLabelText("To"), {
    target: { value: "2026-12-01" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
  expect(screen.getByRole("alert").textContent).toContain("start date");
  expect(api.get).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect((screen.getByLabelText("From") as HTMLInputElement).value).toBe("");
  expect((screen.getByLabelText("To") as HTMLInputElement).value).toBe("");
});

test("clearing a later page restores page one and empty filters", async () => {
  vi.mocked(api.get).mockResolvedValue({
    data: { ...response.data, count: 2, next: "?page=2" },
  });
  page();
  await screen.findByText(event.action);
  fireEvent.change(screen.getByLabelText("Search records"), {
    target: { value: "synthetic" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
  await waitFor(() =>
    expect(api.get).toHaveBeenLastCalledWith(
      "audit/events/",
      expect.objectContaining({ params: { search: "synthetic", page: 1 } }),
    ),
  );
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "Next" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  await screen.findByText(/Page 2/);
  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  await waitFor(() =>
    expect(api.get).toHaveBeenLastCalledWith(
      "audit/events/",
      expect.objectContaining({ params: { page: 1 } }),
    ),
  );
  expect(
    (screen.getByLabelText("Search records") as HTMLInputElement).value,
  ).toBe("");
});

test.each([
  ["profiling.resident", `/residents/${targetId}`, "View person record"],
  ["households.household", `/households/${targetId}`, "View household"],
  ["households.family", `/families?family=${targetId}`, "View family"],
  ["households.housingunit", `/housing/${targetId}`, "View housing unit"],
])(
  "%s events link only to the corresponding existing registry",
  async (target_type, href, label) => {
    vi.mocked(api.get).mockResolvedValue({
      data: {
        ...response.data,
        results: [
          {
            ...event,
            target_type,
            metadata: { private_value: "must not appear" },
          },
        ],
      },
    });
    page();
    expect(
      (await screen.findByRole("link", { name: label })).getAttribute("href"),
    ).toBe(href);
    expect(screen.queryByText("must not appear")).toBeNull();
  },
);

test.each([
  ["health.healthassessment", targetId],
  ["cases.case", targetId],
  ["unknown.target", targetId],
  ["households.household", "../not-a-uuid"],
])(
  "%s / %s remains an identifier without a destination link",
  async (target_type, target_id) => {
    vi.mocked(api.get).mockResolvedValue({
      data: {
        ...response.data,
        results: [{ ...event, target_type, target_id }],
      },
    });
    page();
    await screen.findByText(target_id);
    expect(screen.queryByRole("link")).toBeNull();
  },
);

test("leaving the feed aborts a pending read and ignores a late response", async () => {
  let resolve!: (value: typeof response) => void;
  vi.mocked(api.get).mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const view = page();
  const signal = vi.mocked(api.get).mock.calls[0][1]?.signal;
  view.unmount();
  expect(signal?.aborted).toBe(true);
  await act(async () => resolve(response));
  expect(screen.queryByText(event.action)).toBeNull();
});

// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { api } from "../../api";
import { AxiosError } from "axios";
import { DemoProvider } from "../../demo/store";
import { ProfilingPage, ProfilingProvider } from "./Profiling";

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
  vi.spyOn(api, "get").mockImplementation(async (path) => {
    if (path === "residents/filter-options/") {
      return {
        status: 200,
        data: { puroks: [], record_statuses: ["Active"] },
      };
    }

    return {
      status: 200,
      data: path === "residents/"
        ? { results: [], count: 0, next: null, previous: null }
        : {},
    };
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function RouteProbe() {
  return (
    <output aria-label="Current resident route">
      {useLocation().pathname}
    </output>
  );
}
function page(path = "/residents", databaseOnly = false) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <DemoProvider profilingFixtures persistResidents>
        <ProfilingProvider>
          <RouteProbe />
          <Routes>
            <Route
              path="/residents"
              element={
                <ProfilingPage module="residents" databaseOnly={databaseOnly} />
              }
            />
            <Route
              path="/residents/:id"
              element={
                <ProfilingPage module="residents" databaseOnly={databaseOnly} />
              }
            />
          </Routes>
        </ProfilingProvider>
      </DemoProvider>
    </MemoryRouter>,
  );
}

test("the staff residents directory hides session-only sample records", async () => {
  const directoryResponse = {
    status: 200,
    data: {
      count: 1,
      previous: null,
      results: [
        {
          id: "saved-person",
          reference: "RES-SAVED",
          is_archived: false,
          given_name: "Real",
          family_name: "Record",
          created_at: "2026-11-22T00:00:00Z",
          verification_status: "unverified",
        },
      ],
      next: null,
    },
  };

  const fallback = vi.mocked(api.get).getMockImplementation()!;

  vi.mocked(api.get).mockImplementation((path, config) =>
    path === "residents/"
      ? Promise.resolve(directoryResponse)
      : fallback(path, config),
  );

  page("/residents", true);
  expect(await screen.findByText("RES-SAVED")).toBeTruthy();
  expect(screen.queryByText("Bayonon, Adrian Joseph")).toBeNull();
});

function rejectResidentProfile(status: number) {
  const fallback = vi.mocked(api.get).getMockImplementation()!;

  vi.mocked(api.get).mockImplementation((path, config) => {
    if (path !== "residents/DEMO-R001/") {
      return fallback(path, config);
    }

    const error = new AxiosError(
      `Synthetic HTTP ${status}`,
      "ERR_BAD_REQUEST",
    );

    error.response = {
      status,
      statusText: String(status),
      data: { detail: "Synthetic request failure" },
      headers: {},
      config: { headers: error.config?.headers ?? {} } as NonNullable<
        AxiosError["config"]
      >,
    };

    return Promise.reject(error);
  });
}

test("the staff resident route rejects direct links to session-only sample profiles", async () => {
  rejectResidentProfile(404);
  page("/residents/DEMO-R001", true);
  expect(
    await screen.findByText("Record not found. Return to the directory."),
  ).toBeTruthy();
});
test("resident profile permission failures are not treated as missing records", async () => {
  rejectResidentProfile(403);
  page("/residents/DEMO-R001", true);

  expect(
    await screen.findByRole("button", {
      name: "Retry resident profile",
    }),
  ).toBeTruthy();

  expect(
    screen.queryByText("Record not found. Return to the directory."),
  ).toBeNull();

  expect(
    screen.queryByRole("button", { name: "Edit details" }),
  ).toBeNull();
});

test("malformed database profile responses never expose sample profiles", async () => {
  page("/residents/DEMO-R001", true);

  expect(
    await screen.findByRole("button", {
      name: "Retry resident profile",
    }),
  ).toBeTruthy();

  expect(
    screen.queryByText("Record not found. Return to the directory."),
  ).toBeNull();

  expect(
    screen.queryByRole("button", { name: "Edit details" }),
  ).toBeNull();
});

function complete() {
  fireEvent.click(screen.getByRole("button", { name: "Add resident" }));
  fireEvent.change(screen.getByLabelText("First name"), {
    target: { value: "Synthetic" },
  });
  fireEvent.change(screen.getByLabelText("Surname"), {
    target: { value: "Field Test" },
  });
  fireEvent.change(screen.getByLabelText("Residency classification"), {
    target: { value: "Resident" },
  });
  for (const [label, value] of [
    ["Birth month", "01"],
    ["Birth day", "01"],
    ["Birth year", "2000"],
  ])
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

test("requested fields, generated identifiers, optional email and photo are present", async () => {
  page();
  complete();
  for (const field of [
    "Suffix",
    "Nationality",
    "Place of birth",
    "Contact number",
    "Email address",
    "Residency status",
    "Record status",
  ])
    expect(screen.getByLabelText(field)).toBeTruthy();
  expect(
    (screen.getByLabelText("Person ID") as HTMLInputElement).readOnly,
  ).toBe(true);
  expect(
    (screen.getByLabelText("Date of registration") as HTMLInputElement)
      .readOnly,
  ).toBe(true);
  expect(
    (screen.getByLabelText("Email address") as HTMLInputElement).required,
  ).toBe(false);
  expect(screen.getByText(/Calculated age:/)).toBeTruthy();
  expect(
    (screen.getByLabelText(/Profile photo/) as HTMLInputElement).disabled,
  ).toBe(false);
  expect(
    (screen.getByLabelText("Record status") as HTMLSelectElement).value,
  ).toBe("Active");
});

test("save waits for server confirmation then opens the generated resident", async () => {
  const post = vi.spyOn(api, "post")
    .mockResolvedValueOnce({ status: 200, data: { candidates: [], truncated: false } })
    .mockResolvedValue({
    data: {
      id: "real-id",
      reference: "RES-SYNTHETIC",
      given_name: "Synthetic",
      family_name: "Field Test",
      birth_date: "2000-01-01",
      residency_classification: "Resident",
      record_status: "Active",
      created_at: "2026-11-21T01:00:00Z",
      verification_status: "unverified",
    },
  });
  page();
  complete();
  fireEvent.change(screen.getByLabelText("Nationality"), {
    target: { value: "Synthetic nationality" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
  await waitFor(() => expect(screen.getByText("RES-SYNTHETIC")).toBeTruthy());
  expect(await screen.findByText("Database record")).toBeTruthy();
  expect(screen.getByLabelText("Current resident route").textContent).toBe(
    "/residents/real-id",
  );
  expect(post.mock.calls[0][0]).toBe("residents/duplicate-check/");
  expect(post.mock.calls[1][0]).toBe("residents/");
  expect(post.mock.calls[1][1]).toMatchObject({
    nationality: "Synthetic nationality",
    record_status: "Active",
  });
});

test("failed saves keep the draft open and show a failure", async () => {
  const post = vi.spyOn(api, "post")
    .mockResolvedValueOnce({ status: 200, data: { candidates: [], truncated: false } })
    .mockRejectedValueOnce(new Error("offline"));
  page();
  complete();
  fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
  await waitFor(() =>
    expect(
      screen.getAllByText(/The resident save could not be confirmed/).length,
    ).toBeGreaterThan(0),
  );
  expect((screen.getByLabelText("First name") as HTMLInputElement).value).toBe(
    "Synthetic",
  );
  expect(screen.getByRole("dialog")).toBeTruthy();

  fireEvent.submit(
    screen.getByRole("dialog").querySelector("form")!,
  );

  expect(post).toHaveBeenCalledTimes(2);
  expect(post.mock.calls[1][0]).toBe("residents/");
});

test("reopening a database resident loads its persisted fields", async () => {
  vi.mocked(api.get).mockResolvedValue({
    data: {
      results: [
        {
          id: "saved-id",
          reference: "RES-REOPENED",
          given_name: "Synthetic",
          family_name: "Reopened",
          nationality: "Synthetic nationality",
          record_status: "Moved out",
          created_at: "2026-11-21T01:00:00Z",
          verification_status: "unverified",
        },
      ],
      next: null,
    },
  });
  page("/residents/saved-id");
  expect(await screen.findByText("Database record")).toBeTruthy();
  expect(screen.getByText("Synthetic nationality")).toBeTruthy();
  fireEvent.click(
    screen.getByRole("button", { name: "Residency Information" }),
  );
  expect(screen.getByText("Moved out")).toBeTruthy();
});

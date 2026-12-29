// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { api } from "../../api";
import { DemoProvider } from "../../demo/store";
import { ProfilingPage, ProfilingProvider } from "./Profiling";

vi.mock("../../api", () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

const resident = {
  id: "resident-lifecycle-test",
  reference: "RES-LIFECYCLE-TEST",
  given_name: "Synthetic",
  family_name: "Lifecycle",
  birth_date: "2000-01-01",
  residency_classification: "Resident",
  record_status: "Active",
  verification_status: "unverified",
  created_at: "2026-01-01T00:00:00Z",
  is_archived: false,
};

const archiveUrl = `residents/${resident.id}/archive/`;
const restoreUrl = `residents/${resident.id}/restore/`;

let archived: boolean;
let membershipEnd: string | null;
let includeMembership: boolean;

const household = {
  id: "household-lifecycle-test",
  reference: "HH-LIFECYCLE-TEST",
  label: "Synthetic historical household",
  is_active: true,
};

function axiosFailure(status?: number, detail?: string) {
  return {
    isAxiosError: true,
    message: "Synthetic lifecycle failure",
    ...(status === undefined
      ? {}
      : {
          response: {
            status,
            data: { detail },
          },
        }),
  };
}

beforeEach(() => {
  vi.resetAllMocks();

  archived = false;
  includeMembership = false;
  membershipEnd = "2021-12-31";

  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };

  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };

  vi.mocked(api.get).mockImplementation(async (url, config) => {
    if (url === "auth/csrf/") return { data: {} };

    if (url === "residents/filter-options/") {
      return {
        status: 200,
        data: {
          puroks: [],
          record_statuses: ["Active"],
        },
      };
    }

    if (url === `residents/${resident.id}/`) {
      return {
        status: 200,
        data: { ...resident, is_archived: archived },
      };
    }

    const archiveFilter =
      config?.params instanceof URLSearchParams
        ? config.params.get("is_archived")
        : (config?.params as { is_archived?: boolean | string } | undefined)?.is_archived;

    const visible =
      archiveFilter === false || archiveFilter === "false"
        ? !archived
        : archiveFilter === true || archiveFilter === "true"
          ? archived
          : true;

    const results =
      url === "residents/"
        ? visible
          ? [{ ...resident, is_archived: archived }]
          : []
        : url === "households/"
          ? [household]
          : url === "household-memberships/" && includeMembership
            ? [
                {
                  id: "membership-lifecycle-test",
                  resident: resident.id,
                  household: household.id,
                  family: null,
                  relationship: "Member",
                  is_head: false,
                  occupancy_type: "FAMILY_MEMBER",
                  valid_from: "2020-01-01",
                  valid_to: membershipEnd,
                },
              ]
            : [];

    return {
      status: 200,
      data: {
        results,
        count: results.length,
        next: null,
        previous: null,
      },
    };
  });

  vi.mocked(api.post).mockImplementation(async (url) => {
    if (url === archiveUrl) {
      archived = true;
    } else if (url === restoreUrl) {
      archived = false;
    } else {
      throw new Error(`Unexpected mutation: ${url}`);
    }

    return {
      data: { ...resident, is_archived: archived },
    };
  });

  vi.mocked(api.patch).mockRejectedValue(
    new Error("Unexpected generic profile PATCH"),
  );

  vi.mocked(api.delete).mockRejectedValue(
    new Error("Unexpected permanent deletion"),
  );
});

afterEach(cleanup);

function page(path = "/residents") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <DemoProvider emptyProfiling persistResidents persistHouseholds>
        <ProfilingProvider empty persist>
          <Routes>
            <Route
              path="/residents"
              element={<ProfilingPage module="residents" databaseOnly />}
            />
            <Route
              path="/residents/:id"
              element={<ProfilingPage module="residents" databaseOnly />}
            />
          </Routes>
        </ProfilingProvider>
      </DemoProvider>
    </MemoryRouter>,
  );
}

async function openDirectoryArchive() {
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Archive Lifecycle, Synthetic",
    }),
  );

  return screen.getByRole("dialog", {
    name: "Confirm resident archive",
  });
}

function confirmArchive(dialog: HTMLElement) {
  fireEvent.click(
    within(dialog).getByRole("button", {
      name: "Confirm archive",
    }),
  );
}

function expectNoGenericMutation() {
  expect(api.patch).not.toHaveBeenCalled();
  expect(api.delete).not.toHaveBeenCalled();
}

test("database archive uses the dedicated endpoint and updates the directory", async () => {
  page();

  const dialog = await openDirectoryArchive();

  expect(api.post).not.toHaveBeenCalled();

  confirmArchive(dialog);

  expect(await screen.findByText(/No matching records/)).toBeTruthy();

  expect(api.post).toHaveBeenCalledTimes(1);
  expect(api.post).toHaveBeenCalledWith(archiveUrl, {});
  expect(api.get).toHaveBeenCalledWith("auth/csrf/");
  expectNoGenericMutation();

  fireEvent.click(screen.getByLabelText("Include archived records"));

  expect(
    await screen.findByRole("button", {
      name: "Restore Lifecycle, Synthetic",
    }),
  ).toBeTruthy();
});

test("database directory restore uses the dedicated endpoint", async () => {
  archived = true;
  page();

  await screen.findByText(/No matching records/);

  fireEvent.click(screen.getByLabelText("Include archived records"));

  fireEvent.click(
    await screen.findByRole("button", {
      name: "Restore Lifecycle, Synthetic",
    }),
  );

  expect(
    await screen.findByRole("button", {
      name: "Archive Lifecycle, Synthetic",
    }),
  ).toBeTruthy();

  expect(api.post).toHaveBeenCalledTimes(1);
  expect(api.post).toHaveBeenCalledWith(restoreUrl, {});
  expectNoGenericMutation();
});

test.each([
  [
    409,
    "End or resolve current and scheduled household memberships before archiving this resident.",
    "End or resolve current and scheduled household memberships before archiving this resident.",
  ],
  [
    409,
    "End or resolve current and scheduled housing occupancies before archiving this resident.",
    "End or resolve current and scheduled housing occupancies before archiving this resident.",
  ],
  [
    403,
    "Permission denied",
    "Your account is not permitted to perform this resident operation.",
  ],
  [401, "Authentication required", "Your staff session expired."],
  [
    undefined,
    undefined,
    "The BIMS backend could not be reached or did not respond.",
  ],
] as const)(
  "archive failure %s preserves the resident and confirmation dialog",
  async (status, detail, expectedMessage) => {
    vi.mocked(api.post).mockRejectedValueOnce(axiosFailure(status, detail));

    page();

    const dialog = await openDirectoryArchive();

    confirmArchive(dialog);

    await waitFor(() => {
      expect(within(dialog).getByRole("alert").textContent).toContain(
        expectedMessage,
      );
    });

    expect(
      await screen.findByRole("link", {
        name: "View Lifecycle, Synthetic",
      }),
    ).toBeTruthy();

    expect(
      screen.getByRole("button", {
        name: "Archive Lifecycle, Synthetic",
      }),
    ).toBeTruthy();

    expect(
      (
        within(dialog).getByRole("button", {
          name: "Confirm archive",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);

    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledWith(archiveUrl, {});
    expectNoGenericMutation();
  },
);

test("pending archive prevents repeated confirmation and cancellation", async () => {
  let resolveRequest!: (response: { data: typeof resident }) => void;

  const pending = new Promise<{ data: typeof resident }>((resolve) => {
    resolveRequest = resolve;
  });

  vi.mocked(api.post).mockImplementationOnce(() => pending);

  page();

  const dialog = await openDirectoryArchive();

  const confirm = within(dialog).getByRole("button", {
    name: "Confirm archive",
  }) as HTMLButtonElement;

  act(() => {
    confirm.click();
    confirm.click();
  });

  await waitFor(() => {
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  expect(confirm.disabled).toBe(true);

  expect(
    (
      within(dialog).getByRole("button", {
        name: "Cancel",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);

  expect(
    (
      within(dialog).getByRole("button", {
        name: "Close form",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);

  fireEvent(
    dialog,
    new Event("cancel", {
      bubbles: true,
      cancelable: true,
    }),
  );

  expect(
    screen.getByRole("dialog", {
      name: "Confirm resident archive",
    }),
  ).toBeTruthy();

  expect(
    screen.getByRole("link", {
      name: "View Lifecycle, Synthetic",
    }),
  ).toBeTruthy();

  expect(api.post).toHaveBeenCalledTimes(1);

  await act(async () => {
    archived = true;

    resolveRequest({
      data: { ...resident, is_archived: true },
    });
  });

  expect(await screen.findByText(/No matching records/)).toBeTruthy();

  expect(
    screen.queryByRole("dialog", {
      name: "Confirm resident archive",
    }),
  ).toBeNull();

  expect(api.post).toHaveBeenCalledTimes(1);
  expectNoGenericMutation();
});

test("database archive remains authoritative when local membership is unresolved", async () => {
  includeMembership = true;
  membershipEnd = null;

  const detail =
    "End or resolve current and scheduled household memberships before archiving this resident.";

  vi.mocked(api.post).mockRejectedValueOnce(axiosFailure(409, detail));

  page(`/residents/${resident.id}`);

  fireEvent.click(
    await screen.findByRole("button", {
      name: "Household Membership",
    }),
  );

  const history = await screen.findByRole("region", {
    name: "Household Membership",
  });

  await waitFor(() => {
    expect(history.textContent).toContain("Current");
  });

  const historyBefore = history.textContent;

  fireEvent.click(
    screen.getByRole("button", {
      name: "Archive resident",
    }),
  );

  const dialog = screen.getByRole("dialog", {
    name: "Confirm resident archive",
  });

  confirmArchive(dialog);

  await waitFor(() => {
    expect(within(dialog).getByRole("alert").textContent).toContain(detail);
  });

  expect(await screen.findByText("Active record")).toBeTruthy();

  await waitFor(() => {
    expect(
      screen.getByRole("region", {
        name: "Household Membership",
      }).textContent,
    ).toBe(historyBefore);
  });

  expect(api.post).toHaveBeenCalledTimes(1);
  expect(api.post).toHaveBeenCalledWith(archiveUrl, {});
  expectNoGenericMutation();
});

test("database archive and restore preserve completed membership history", async () => {
  includeMembership = true;

  page(`/residents/${resident.id}`);

  fireEvent.click(
    await screen.findByRole("button", {
      name: "Household Membership",
    }),
  );

  const history = await screen.findByRole("region", {
    name: "Household Membership",
  });

  await waitFor(() => {
    expect(history.textContent).toContain("31 Dec 2021");
  });

  const historyBefore = history.textContent;

  expect(historyBefore).not.toContain("Current");

  fireEvent.click(
    screen.getByRole("button", {
      name: "Archive resident",
    }),
  );

  confirmArchive(
    screen.getByRole("dialog", {
      name: "Confirm resident archive",
    }),
  );

  fireEvent.click(await screen.findByLabelText("Include archived records"));

  fireEvent.click(
    await screen.findByRole("link", {
      name: "View Lifecycle, Synthetic",
    }),
  );

  expect(await screen.findByText("Archived record")).toBeTruthy();

  fireEvent.click(
    await screen.findByRole("button", {
      name: "Household Membership",
    }),
  );

  expect(
    screen.getByRole("region", {
      name: "Household Membership",
    }).textContent,
  ).toBe(historyBefore);

  fireEvent.click(
    screen.getByRole("button", {
      name: "Restore resident",
    }),
  );

  expect(await screen.findByText("Active record")).toBeTruthy();

  await waitFor(() => {
    expect(
      screen.getByRole("region", {
        name: "Household Membership",
      }).textContent,
    ).toBe(historyBefore);
  });

  expect(api.post).toHaveBeenCalledTimes(2);
  expect(api.post).toHaveBeenNthCalledWith(1, archiveUrl, {});
  expect(api.post).toHaveBeenNthCalledWith(2, restoreUrl, {});
  expectNoGenericMutation();
});

test("failed database restoration preserves the archived record", async () => {
  archived = true;

  vi.mocked(api.post).mockRejectedValueOnce(
    axiosFailure(403, "Permission denied"),
  );

  page(`/residents/${resident.id}`);

  expect(await screen.findByText("Archived record")).toBeTruthy();

  fireEvent.click(
    screen.getByRole("button", {
      name: "Restore resident",
    }),
  );

  await waitFor(() => {
    expect(
      screen.getAllByText(
        /Your account is not permitted to perform this resident operation/,
      ).length,
    ).toBeGreaterThan(0);
  });

  expect(await screen.findByText("Archived record")).toBeTruthy();

  expect(
    screen.getByRole("button", {
      name: "Restore resident",
    }),
  ).toBeTruthy();

  expect(api.post).toHaveBeenCalledTimes(1);
  expect(api.post).toHaveBeenCalledWith(restoreUrl, {});
  expectNoGenericMutation();
});

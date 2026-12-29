// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { api } from "../../api";
import { DemoProvider } from "../../demo/store";
import { ProfilingPage, ProfilingProvider } from "./Profiling";
import { ResidentProfileLayout } from "./components/ResidentProfileLayout";

vi.mock("../../api", () => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn() },
}));
const saved = {
  id: "synthetic-resident",
  reference: "RS-SYNTHETIC",
  given_name: "Synthetic",
  family_name: "Resident",
  birth_date: "1990-06-15",
  created_at: "2026-12-13T00:00:00Z",
  record_status: "Active",
  photo_url: "/synthetic-photo.png",
};
beforeEach(() => {
  vi.resetAllMocks();
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callback(0);
    return 0;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = vi.fn(() => "blob:synthetic-photo");
      static revokeObjectURL = vi.fn();
    },
  );
  vi.mocked(api.get).mockImplementation(async (path) => ({
    data: { results: path === "residents/" ? [saved] : [], next: null },
  }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function RouteProbe() {
  return (
    <output aria-label="Current resident route">
      {useLocation().pathname}
    </output>
  );
}
function page(path = "/residents") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <DemoProvider profilingFixtures persistResidents>
        <ProfilingProvider>
          <RouteProbe />
          <Routes>
            <Route
              path="/residents"
              element={<ProfilingPage module="residents" />}
            />
            <Route
              path="/residents/:id"
              element={<ProfilingPage module="residents" />}
            />
          </Routes>
        </ProfilingProvider>
      </DemoProvider>
    </MemoryRouter>,
  );
}
function register() {
  page();
  fireEvent.click(screen.getByRole("button", { name: "Add resident" }));
}
function complete() {
  for (const [label, value] of [
    ["First name", "Synthetic"],
    ["Surname", "New resident"],
    ["Birth month", "01"],
    ["Birth day", "01"],
    ["Birth year", "2000"],
  ])
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

test("registration is one named dialog with five exposed sections and unchanged field requirements", () => {
  register();
  expect(screen.getByRole("heading", { name: "Register resident" })).toBe(
    document.activeElement,
  );
  const form = screen.getByRole("dialog", { name: "Register resident" });
  expect(within(form).queryByRole("main")).toBeNull();
  expect(form.querySelectorAll("details")).toHaveLength(0);
  for (const label of [
    "Person ID",
    "First name",
    "Middle name",
    "Surname",
    "Suffix",
    "Age",
    "Sex",
    "Civil status",
    "Nationality",
    "Place of birth",
    "Contact number",
    "Email address",
    "Residency classification",
    "Residency status",
    "Purok",
    "Date of registration",
    "Household",
    "Family",
    "Relationship",
    "Record status",
  ]) {
    expect(within(form).getByLabelText(label)).toBeTruthy();
  }
  for (const label of [
    "First name",
    "Surname",
    "Birth month",
    "Birth day",
    "Birth year",
  ])
    expect((screen.getByLabelText(label) as HTMLInputElement).required).toBe(
      true,
    );
  for (const label of [
    "Middle name",
    "Email address",
    "Contact number",
    "Purok",
    "Residency classification",
    "Family",
    "Household",
  ])
    expect((screen.getByLabelText(label) as HTMLInputElement).required).toBe(
      false,
    );
  for (const label of ["Person ID", "Age", "Date of registration"])
    expect((screen.getByLabelText(label) as HTMLInputElement).readOnly).toBe(
      true,
    );
  expect(
    (screen.getByLabelText("Record status") as HTMLSelectElement).value,
  ).toBe("Active");
});

test("section navigation focuses its heading and keeps all required fields available", () => {
  register();
  const nav = within(
    screen.getByRole("navigation", { name: "Resident form sections" }),
  );
  fireEvent.click(nav.getByRole("button", { name: "Household and family" }));
  expect(document.activeElement).toBe(
    screen.getByRole("heading", { name: "Household and family" }),
  );
  expect(
    nav
      .getByRole("button", { name: "Household and family" })
      .getAttribute("aria-current"),
  ).toBe("location");
  expect(
    screen
      .getByRole("region", { name: "Personal information" })
      .hasAttribute("hidden"),
  ).toBe(false);
  expect(
    (screen.getByLabelText("First name") as HTMLInputElement).checkValidity(),
  ).toBe(false);
  fireEvent.change(screen.getByLabelText("Household"), {
    target: { value: "DEMO-H001" },
  });
  const family = screen.getByLabelText("Family") as HTMLSelectElement;
  expect(
    Array.from(family.options).some((option) => option.text === "Family 1"),
  ).toBe(true);
  expect(family.value).toBe("");
});

test("editing uses the specific title, persisted identifiers and timestamp", async () => {
  page("/residents/synthetic-resident");
  fireEvent.click(await screen.findByRole("button", { name: "Edit details" }));
  expect(screen.getByRole("dialog", { name: "Edit resident" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Edit resident" })).toBe(
    document.activeElement,
  );
  expect((screen.getByLabelText("Person ID") as HTMLInputElement).value).toBe(
    "RS-SYNTHETIC",
  );
  expect(
    (screen.getByLabelText("Date of registration") as HTMLInputElement).value,
  ).toBe("13 Dec 2026, 08:00 PHT");
  expect((screen.getByLabelText("Birth year") as HTMLInputElement).value).toBe(
    "1990",
  );
});

test("unsaved Cancel and Escape require explicit discard, keeping draft on refusal", () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  register();
  complete();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(confirm).toHaveBeenCalledOnce();
  expect((screen.getByLabelText("First name") as HTMLInputElement).value).toBe(
    "Synthetic",
  );
  fireEvent(
    screen.getByRole("dialog"),
    new Event("cancel", { bubbles: true, cancelable: true }),
  );
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("dialog")).toBeTruthy();
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("pending save disables all mutations and navigation, then waits for server confirmation", async () => {
  let finish!: (value: { data: typeof saved }) => void;
  vi.mocked(api.post)
    .mockResolvedValueOnce({ status: 200, data: { candidates: [], truncated: false } })
    .mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  register();
  complete();
  fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
  await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
  expect(
    screen.getByRole("dialog", { name: "Register resident" }),
  ).toBeTruthy();
  for (const button of screen.getAllByRole("button"))
    expect(button.matches(":disabled")).toBe(true);
  expect(screen.getByLabelText("Profile photo").matches(":disabled")).toBe(
    true,
  );
  fireEvent.submit(screen.getByRole("dialog").querySelector("form")!);
  expect(api.post).toHaveBeenCalledTimes(2);
  expect(vi.mocked(api.post).mock.calls[0][0]).toBe(
    "residents/duplicate-check/",
  );
  expect(vi.mocked(api.post).mock.calls[1][0]).toBe("residents/");
  finish({ data: { ...saved, id: "synthetic-new" } });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(
    await screen.findByRole("button", { name: "Edit details" }),
  ).toBeTruthy();
  expect(screen.getByLabelText("Current resident route").textContent).toBe(
    "/residents/synthetic-new",
  );
});

test("failed save announces and focuses the error while preserving fields, household, family and photo", async () => {
  vi.mocked(api.post)
    .mockResolvedValueOnce({ status: 200, data: { candidates: [], truncated: false } })
    .mockRejectedValueOnce(new Error("Synthetic unavailable"));
  register();
  complete();
  fireEvent.change(screen.getByLabelText("Household"), {
    target: { value: "DEMO-H001" },
  });
  const family = screen.getByLabelText("Family") as HTMLSelectElement;
  fireEvent.change(family, { target: { value: family.options[1].value } });
  const familyId = family.value;
  const photo = new File(["synthetic"], "synthetic.png", { type: "image/png" });
  fireEvent.change(screen.getByLabelText("Profile photo"), {
    target: { files: [photo] },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
  const error = await screen.findByRole("alert");
  expect(error.textContent).toContain(
    "The resident save could not be confirmed",
  );
  expect(document.activeElement).toBe(error);
  expect((screen.getByLabelText("First name") as HTMLInputElement).value).toBe(
    "Synthetic",
  );
  expect((screen.getByLabelText("Family") as HTMLSelectElement).value).toBe(
    familyId,
  );
  expect(
    screen
      .getByRole("img", { name: "Profile photo preview" })
      .getAttribute("src"),
  ).toBe("blob:synthetic-photo");
  expect(api.post).toHaveBeenCalledTimes(2);
  expect(vi.mocked(api.post).mock.calls[1][0]).toBe("residents/");
  expect((vi.mocked(api.post).mock.calls[1][1] as FormData).get("photo")).toBe(
    photo,
  );
});

test("failed-save alert receives focus in the same commit that exposes it", async () => {
  let rejectSave!: (error: Error) => void;
  vi.mocked(api.post).mockImplementation(
    () =>
      new Promise((_resolve, reject) => {
        rejectSave = reject;
      }),
  );
  register();
  complete();
  let exposedAlert: Element | null = null;
  let focusAtExposure: Element | null = null;
  const observer = new MutationObserver(() => {
    const alert = document.querySelector('[role="alert"]');
    if (alert && !exposedAlert) {
      exposedAlert = alert;
      focusAtExposure = document.activeElement;
    }
  });
  observer.observe(document.body, { subtree: true, childList: true });
  try {
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(api.post).toHaveBeenCalledOnce());
    rejectSave(new Error("Synthetic unavailable"));
    const alert = await screen.findByRole("alert");
    await waitFor(() => expect(exposedAlert).toBe(alert));
    expect(focusAtExposure).toBe(alert);
  } finally {
    observer.disconnect();
  }
});

test("photo control accepts JPEG/PNG, rejects over 5 MiB and wrong types, and falls back on image failure", async () => {
  register();
  const input = screen.getByLabelText("Profile photo") as HTMLInputElement;
  expect(input.accept).toBe("image/jpeg,image/png");
  fireEvent.change(input, {
    target: {
      files: [new File(["synthetic"], "wrong.txt", { type: "text/plain" })],
    },
  });
  expect(screen.getByRole("alert").textContent).toContain("JPEG or PNG");
  fireEvent.change(input, {
    target: {
      files: [
        new File([new Uint8Array(5 * 1024 * 1024 + 1)], "large.png", {
          type: "image/png",
        }),
      ],
    },
  });
  expect(screen.getByRole("alert").textContent).toContain("5 MiB");
  for (const type of ["image/jpeg", "image/png"]) {
    fireEvent.change(input, {
      target: { files: [new File(["synthetic"], "valid-photo", { type })] },
    });
    expect(screen.queryByRole("alert")).toBeNull();
  }
  fireEvent.error(screen.getByRole("img", { name: "Profile photo preview" }));
  expect(screen.getByText(/No photo/)).toBeTruthy();
});

test("editing an existing unknown birthdate keeps it optional and saves through PATCH", async () => {
  vi.mocked(api.get).mockImplementation(async (path) => ({
    data: {
      results: path === "residents/" ? [{ ...saved, birth_date: null }] : [],
      next: null,
    },
  }));
  vi.mocked(api.patch).mockResolvedValue({
    data: { ...saved, given_name: "Updated synthetic", birth_date: null },
  });
  page("/residents/synthetic-resident");
  fireEvent.click(await screen.findByRole("button", { name: "Edit details" }));
  expect(
    (screen.getByLabelText("Birth year") as HTMLInputElement).required,
  ).toBe(false);
  fireEvent.change(screen.getByLabelText("First name"), {
    target: { value: "Updated synthetic" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(api.patch).toHaveBeenCalledWith(
    "residents/synthetic-resident/",
    expect.objectContaining({
      given_name: "Updated synthetic",
      birth_date: null,
    }),
  );
  expect(api.post).not.toHaveBeenCalled();
});

test("unsaved partial birthdate warns on page unload and the warning clears on confirmed discard", () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  register();
  fireEvent.change(screen.getByLabelText("Birth month"), {
    target: { value: "01" },
  });
  const attempt = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(attempt);
  expect(attempt.defaultPrevented).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  const cleanAttempt = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(cleanAttempt);
  expect(cleanAttempt.defaultPrevented).toBe(false);
});

test("additional supplied fields remain accessible in the form", () => {
  render(
    <ResidentProfileLayout
      draft={{ id: "synthetic", name: "Synthetic" }}
      existing={false}
      fields={{
        extension: (
          <label>
            Existing extra field
            <input />
          </label>
        ),
      }}
      photoUrl=""
      photoDisabled={false}
      onPhotoChange={() => {}}
      ageSummary={null}
    >
      {null}
    </ResidentProfileLayout>,
  );
  expect(
    within(
      screen.getByRole("region", { name: "Record status section" }),
    ).getByLabelText("Existing extra field"),
  ).toBeTruthy();
});

test("editing shows a stored Purok outside the options and saves it without substitution", async () => {
  vi.mocked(api.get).mockImplementation(async (path) => ({
    data: {
      results:
        path === "residents/"
          ? [{ ...saved, purok: "Synthetic recorded Purok" }]
          : [],
      next: null,
    },
  }));
  vi.mocked(api.patch).mockResolvedValue({
    data: { ...saved, purok: "Synthetic recorded Purok" },
  });
  page("/residents/synthetic-resident");
  fireEvent.click(await screen.findByRole("button", { name: "Edit details" }));
  const purok = screen.getByLabelText("Purok") as HTMLSelectElement;
  expect(purok.value).toBe("Synthetic recorded Purok");
  expect(purok.selectedOptions[0].textContent).toBe("Synthetic recorded Purok");
  fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
  await waitFor(() =>
    expect(api.patch).toHaveBeenCalledWith(
      "residents/synthetic-resident/",
      expect.objectContaining({ purok: "Synthetic recorded Purok" }),
    ),
  );
});

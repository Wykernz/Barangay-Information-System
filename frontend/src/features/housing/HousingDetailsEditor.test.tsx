// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../../api";
import HousingDetailsEditor from "./HousingDetailsEditor";
import type { HousingUnit } from "./types";
import { BUILDING_USE_OPTIONS } from "../profiling/buildingUses";

vi.mock("../../api", () => ({ api: { get: vi.fn(), patch: vi.fn() } }));
const unit: HousingUnit = {
  id: "synthetic-unit",
  reference: "HU-SYNTHETIC",
  label: "Synthetic existing property",
  house_number: "S-1",
  address_text: "Synthetic address",
  purok_sitio: "",
  property_type: "RENTAL_PROPERTY",
  is_active: true,
};
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.get).mockResolvedValue({ data: {} });
  vi.mocked(api.patch).mockResolvedValue({
    data: { ...unit, label: "Synthetic corrected property" },
  });
});
afterEach(cleanup);
function page(record = unit) {
  const onSaved = vi.fn();
  const view = render(<HousingDetailsEditor unit={record} onSaved={onSaved} />);
  fireEvent.click(screen.getByRole("button", { name: "Edit housing details" }));
  return { ...view, onSaved };
}

test("unchanged details do not enable a save or make a request", () => {
  page();
  expect(
    (
      screen.getByRole("button", {
        name: "Save housing details",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  expect(
    (screen.getByLabelText("Property type") as HTMLSelectElement).value,
  ).toBe("RENTAL_PROPERTY");
  expect(api.patch).not.toHaveBeenCalled();
});

test.each(BUILDING_USE_OPTIONS)(
  "building use %s saves independently and reopens from the confirmed record",
  async (building_use) => {
    const initial = {
      ...unit,
      building_use: building_use === "Commercial" ? "Other" : "Commercial",
    };
    const saved = { ...initial, building_use };
    vi.mocked(api.patch).mockResolvedValue({ data: saved });
    const { onSaved, rerender } = page(initial);
    fireEvent.change(screen.getByLabelText("Building use"), {
      target: { value: building_use },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Save housing details" }),
    );
    await screen.findByText("Housing details saved.");
    expect(api.patch).toHaveBeenCalledWith(
      `housing-units/${unit.id}/`,
      { building_use },
      { signal: expect.any(AbortSignal) },
    );
    expect(onSaved).toHaveBeenCalledWith(saved);
    rerender(<HousingDetailsEditor unit={saved} onSaved={onSaved} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Edit housing details" }),
    );
    expect(
      (screen.getByLabelText("Building use") as HTMLSelectElement).value,
    ).toBe(building_use);
    expect(
      (screen.getByLabelText("Property type") as HTMLSelectElement).value,
    ).toBe("RENTAL_PROPERTY");
  },
);

test("a label correction sends only the changed field after CSRF and reports success", async () => {
  const { onSaved } = page();
  fireEvent.change(screen.getByLabelText("Housing unit label"), {
    target: { value: "  Synthetic corrected property  " },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save housing details" }));
  await screen.findByText("Housing details saved.");
  expect(api.patch).toHaveBeenCalledWith(
    "housing-units/synthetic-unit/",
    { label: "Synthetic corrected property" },
    { signal: expect.any(AbortSignal) },
  );
  expect(vi.mocked(api.get).mock.invocationCallOrder[0]).toBeLessThan(
    vi.mocked(api.patch).mock.invocationCallOrder[0],
  );
  expect(onSaved).toHaveBeenCalledWith(
    expect.objectContaining({ id: unit.id, reference: unit.reference }),
  );
});

test.each([undefined, "LEGACY_UNKNOWN"])(
  "an unavailable property type %s is preserved when editing another field",
  async (property_type) => {
    page({ ...unit, property_type });
    expect(
      (screen.getByLabelText("Property type") as HTMLSelectElement).value,
    ).toBe(property_type ?? "");
    fireEvent.change(screen.getByLabelText("House number"), {
      target: { value: "S-2" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Save housing details" }),
    );
    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith(
        expect.any(String),
        { house_number: "S-2" },
        expect.any(Object),
      ),
    );
  },
);

test("staff can explicitly choose a supported type and clear an address without changing identity or occupants", async () => {
  page();
  fireEvent.change(screen.getByLabelText("Property type"), {
    target: { value: "BOARDING_HOUSE" },
  });
  fireEvent.change(screen.getByLabelText("Address"), { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "Save housing details" }));
  await waitFor(() =>
    expect(api.patch).toHaveBeenCalledWith(
      expect.any(String),
      { property_type: "BOARDING_HOUSE", address_text: "" },
      expect.any(Object),
    ),
  );
});

test("permission failure retains the draft and never announces success", async () => {
  vi.mocked(api.patch).mockRejectedValue({
    isAxiosError: true,
    response: { status: 403 },
  });
  const { onSaved } = page();
  fireEvent.change(screen.getByLabelText("Housing unit label"), {
    target: { value: "Synthetic pending correction" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save housing details" }));
  expect(await screen.findByRole("alert")).toHaveProperty(
    "textContent",
    "Your account is not permitted to edit this housing unit.",
  );
  expect(
    (screen.getByLabelText("Housing unit label") as HTMLInputElement).value,
  ).toBe("Synthetic pending correction");
  expect(onSaved).not.toHaveBeenCalled();
});

test("canceling editing leaves the saved record unchanged", () => {
  const { onSaved } = page();
  fireEvent.change(screen.getByLabelText("Housing unit label"), {
    target: { value: "Discard this synthetic draft" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Cancel editing" }));
  fireEvent.click(screen.getByRole("button", { name: "Edit housing details" }));
  expect(
    (screen.getByLabelText("Housing unit label") as HTMLInputElement).value,
  ).toBe(unit.label);
  expect(api.patch).not.toHaveBeenCalled();
  expect(onSaved).not.toHaveBeenCalled();
});

test("leaving during CSRF preparation aborts and prevents a late PATCH", async () => {
  let resolve!: (response: { data: object }) => void;
  vi.mocked(api.get).mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const { unmount, onSaved } = page();
  fireEvent.change(screen.getByLabelText("House number"), {
    target: { value: "S-3" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save housing details" }));
  const signal = vi.mocked(api.get).mock.calls[0][1]?.signal;
  unmount();
  expect(signal?.aborted).toBe(true);
  await act(async () => resolve({ data: {} }));
  expect(api.patch).not.toHaveBeenCalled();
  expect(onSaved).not.toHaveBeenCalled();
});

test("a late mutation response after leaving cannot update the next screen", async () => {
  let resolve!: (response: { data: HousingUnit }) => void;
  vi.mocked(api.patch).mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const { unmount, onSaved } = page();
  fireEvent.change(screen.getByLabelText("House number"), {
    target: { value: "S-4" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save housing details" }));
  await waitFor(() => expect(api.patch).toHaveBeenCalled());
  unmount();
  await act(async () => resolve({ data: { ...unit, house_number: "S-4" } }));
  expect(onSaved).not.toHaveBeenCalled();
});

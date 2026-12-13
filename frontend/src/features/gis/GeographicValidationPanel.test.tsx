// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import GeographicValidationPanel from "./GeographicValidationPanel";

import {
  geographicValidationApi,
  type GeographicValidationSnapshot,
} from "./geographicValidationApi";

vi.mock("./geographicValidationApi", () => ({
  geographicValidationApi: {
    read: vi.fn(),
    validate: vi.fn(),
  },
}));

const LOCATION_ID = "synthetic-location";
const SELECTION_ID = "synthetic-selection";

const read = vi.mocked(geographicValidationApi.read);
const validate = vi.mocked(geographicValidationApi.validate);

function snapshot(
  overrides: Partial<GeographicValidationSnapshot> = {},
): GeographicValidationSnapshot {
  return {
    available: true,
    availability_reason: null,
    freshness: "NOT_VALIDATED",
    authoritative: false,
    location_id: LOCATION_ID,
    current_location_id: LOCATION_ID,
    selection_revision: SELECTION_ID,
    stale_reasons: [],
    evidence: null,
    ...overrides,
  };
}

const evidence = {
  id: "synthetic-evidence",
  operation_id: "synthetic-operation",
  location_id: LOCATION_ID,
  selection_revision: SELECTION_ID,
  boundary_version_id: "synthetic-boundary",
  classification: "INSIDE" as const,
  reason: "SYNTHETIC_TEST",
  accuracy_m: "5.00",
  accuracy_state: "KNOWN",
  measurement_state: "AVAILABLE",
  distance_to_boundary_m: "50.00",
  algorithm_version: "test-algorithm",
  metric_policy_version: "test-metric",
  tolerance_policy_version: "test-tolerance",
  tolerance_m: "2.00",
};

function mount(
  overrides: Partial<
    React.ComponentProps<typeof GeographicValidationPanel>
  > = {},
) {
  return render(
    <GeographicValidationPanel
      locationId={LOCATION_ID}
      enabled={true}
      active={true}
      online={true}
      {...overrides}
    />,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  read.mockResolvedValue(snapshot());
});

afterEach(() => {
  cleanup();
});

describe("Geographic validation panel", () => {
  it("loads the saved location without automatically validating", async () => {
    mount();

    await screen.findByText("Not yet geographically validated");

    expect(read).toHaveBeenCalledWith(LOCATION_ID, expect.any(AbortSignal));

    expect(validate).not.toHaveBeenCalled();
  });

  it("validates only after an explicit staff action", async () => {
    validate.mockResolvedValue(
      snapshot({
        freshness: "CURRENT",
        authoritative: true,
        evidence,
      }),
    );

    mount();

    await screen.findByText("Not yet geographically validated");

    fireEvent.click(
      screen.getByRole("button", {
        name: "Validate location",
      }),
    );

    await waitFor(() => {
      expect(validate).toHaveBeenCalledWith(
        LOCATION_ID,
        {
          expected_selection_revision: SELECTION_ID,
          operation_id: expect.any(String),
        },
        expect.any(AbortSignal),
      );
    });

    await screen.findByText("Current evidence as of the last server response.");
  });

  it("does not treat stale evidence as authoritative", async () => {
    read.mockResolvedValue(
      snapshot({
        freshness: "STALE",
        authoritative: false,
        stale_reasons: ["SELECTION_REVISION_CHANGED"],
        evidence,
      }),
    );

    mount();

    await screen.findByText("Previous validation is stale");

    expect(
      screen.queryByText("Current evidence as of the last server response."),
    ).toBeNull();
  });

  it("disables validation when no approved boundary exists", async () => {
    read.mockResolvedValue(
      snapshot({
        available: false,
        availability_reason: "MISSING_BOUNDARY",
        freshness: "UNAVAILABLE",
      }),
    );

    mount();

    await waitFor(() => {
      expect(
        screen.getByRole("button", {
          name: "Refresh status",
        }),
      ).toHaveProperty("disabled", false);
    });

    expect(
      screen.getByRole("button", {
        name: "Validate location",
      }),
    ).toHaveProperty("disabled", true);

    expect(validate).not.toHaveBeenCalled();
  });

  it("never requests authoritative validation offline", () => {
    mount({ online: false });

    expect(read).not.toHaveBeenCalled();
    expect(validate).not.toHaveBeenCalled();

    expect(
      screen.queryByRole("button", {
        name: "Validate location",
      }),
    ).toBeNull();
  });

  it("does not validate an unsaved location", () => {
    mount({ locationId: null });

    screen.getByText("No saved location");

    expect(read).not.toHaveBeenCalled();
    expect(validate).not.toHaveBeenCalled();
  });

  it("blocks validation for inactive properties", async () => {
    mount({ active: false });

    await screen.findByText("Not yet geographically validated");

    expect(
      screen.getByRole("button", {
        name: "Validate location",
      }),
    ).toHaveProperty("disabled", true);
  });

  it("does not claim success when the server denies access", async () => {
    read.mockRejectedValue({
      isAxiosError: true,
      response: {
        status: 403,
      },
    });

    mount();

    const notice = await screen.findByText(
      "Your account does not have permission for this geographic validation operation.",
    );

    expect(notice.getAttribute("role")).toBe("status");
    expect(notice.classList.contains("gv-restricted")).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();

    screen.getByText("Geographic validation restricted");

    expect(
      screen.queryByText("Current evidence as of the last server response."),
    ).toBeNull();

    expect(validate).not.toHaveBeenCalled();
  });
});

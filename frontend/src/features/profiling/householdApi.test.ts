import { afterEach, expect, test, vi } from "vitest";
import { api } from "../../api";
import { loadHousingUnits } from "./householdApi";

vi.mock("../../api", () => ({ api: { get: vi.fn() } }));
afterEach(() => vi.resetAllMocks());

test("housing adapter retains recorded building use and defaults an older response without inference", async () => {
  vi.mocked(api.get).mockResolvedValue({
    data: {
      next: null,
      results: [
        {
          id: "synthetic-1",
          reference: "HU-S1",
          label: "Synthetic commercial",
          building_use: "Commercial",
          property_type: "PRIVATE_HOME",
        },
        {
          id: "synthetic-2",
          reference: "HU-S2",
          label: "Synthetic legacy",
          property_type: "RENTAL_PROPERTY",
        },
      ],
    },
  });
  const rows = await loadHousingUnits(new AbortController().signal);
  expect(rows.map((row) => row.buildingUse)).toEqual([
    "Commercial",
    "Not recorded",
  ]);
});

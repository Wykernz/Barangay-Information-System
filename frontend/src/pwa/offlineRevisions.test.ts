import { afterEach, expect, test, vi } from "vitest";
import { api } from "../api";
import { loadPreparedLocationRevisions } from "./offlineRevisions";

afterEach(() => vi.restoreAllMocks());

const unitA = "00000000-0000-4000-8000-000000000001";
const unitB = "00000000-0000-4000-8000-000000000002";
const other = "00000000-0000-4000-8000-000000000003";
const revisionA = "00000000-0000-4000-8000-000000000004";
const revisionB = "00000000-0000-4000-8000-000000000005";

test("only prepared units' unique current revision IDs survive pagination", async () => {
  const signal = new AbortController().signal;
  const get = vi
    .spyOn(api, "get")
    .mockResolvedValueOnce({
      data: {
        results: [
          { id: revisionA, housing_unit: unitA },
          { id: revisionB, housing_unit: unitB },
          { id: revisionA, housing_unit: other },
        ],
        next: "page-two",
      },
    } as never)
    .mockResolvedValueOnce({
      data: { results: [{ id: revisionB, housing_unit: unitB }], next: null },
    } as never);
  await expect(
    loadPreparedLocationRevisions([unitA, unitB], signal),
  ).resolves.toEqual({ [unitA]: revisionA });
  expect(get).toHaveBeenNthCalledWith(1, "housing-locations/current/", {
    params: { page: 1 },
    signal,
  });
  expect(get).toHaveBeenNthCalledWith(2, "housing-locations/current/", {
    params: { page: 2 },
    signal,
  });
});

test("invalid revision IDs and unavailable reads never become expected revisions", async () => {
  vi.spyOn(api, "get").mockResolvedValueOnce({
    data: { results: [{ id: "bad-id", housing_unit: unitA }], next: null },
  } as never);
  await expect(
    loadPreparedLocationRevisions([unitA], new AbortController().signal),
  ).resolves.toEqual({});
  vi.spyOn(api, "get").mockRejectedValue(new Error("Synthetic denied read"));
  await expect(
    loadPreparedLocationRevisions([unitA], new AbortController().signal),
  ).rejects.toThrow(/denied/);
});

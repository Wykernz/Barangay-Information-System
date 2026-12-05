import { afterEach, expect, test, vi } from "vitest";
import { api } from "../api";
import {
  prepareLocationCommand,
  uploadLocationCommand,
} from "./locationCommand";

afterEach(() => vi.restoreAllMocks());

const base = {
  operationId: "00000000-0000-4000-8000-000000000001",
  housingUnit: "00000000-0000-4000-8000-000000000002",
  expectedLocation: null,
  longitude: 124.1,
  latitude: 12.3,
  source: " Synthetic staff capture ",
  collectionMethod: " Manual coordinate entry ",
  accuracy: "2.50",
  queuedAt: "2026-12-05T00:00:00.000Z",
};

test("queued location command preserves one operation ID and expected revision", async () => {
  const command = prepareLocationCommand(base);
  expect(command.coordinates).toEqual([124.1, 12.3]);
  expect(command.source).toBe("Synthetic staff capture");
  vi.spyOn(api, "get").mockResolvedValue({ data: {} });
  const post = vi
    .spyOn(api, "post")
    .mockResolvedValue({ data: { id: base.operationId } });
  await uploadLocationCommand(command);
  expect(post).toHaveBeenCalledWith("housing-locations/", {
    operation_id: base.operationId,
    housing_unit: base.housingUnit,
    expected_location: null,
    coordinates: [124.1, 12.3],
    source: "Synthetic staff capture",
    collection_method: "Manual coordinate entry",
    source_crs: "EPSG:4326",
    accuracy_m: "2.50",
  });
  expect(api.get).toHaveBeenCalledWith("auth/csrf/");
});

test("invalid coordinate, source, accuracy and operation ID never form a queue item", () => {
  expect(() => prepareLocationCommand({ ...base, longitude: 181 })).toThrow();
  expect(() =>
    prepareLocationCommand({ ...base, latitude: Number.NaN }),
  ).toThrow();
  expect(() => prepareLocationCommand({ ...base, source: " " })).toThrow();
  expect(() => prepareLocationCommand({ ...base, accuracy: "-1" })).toThrow();
  expect(() =>
    prepareLocationCommand({ ...base, operationId: "not-a-uuid" }),
  ).toThrow();
  expect(() =>
    prepareLocationCommand({ ...base, housingUnit: "not-a-uuid" }),
  ).toThrow();
  expect(() =>
    prepareLocationCommand({ ...base, expectedLocation: "not-a-uuid" }),
  ).toThrow();
});

test("a version conflict remains for explicit review without automatic retry", async () => {
  vi.spyOn(api, "get").mockResolvedValue({ data: {} });
  const conflict = new Error("Synthetic 409 conflict");
  const post = vi.spyOn(api, "post").mockRejectedValue(conflict);
  await expect(
    uploadLocationCommand(prepareLocationCommand(base)),
  ).rejects.toBe(conflict);
  expect(post).toHaveBeenCalledTimes(1);
});

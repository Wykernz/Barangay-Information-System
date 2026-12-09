import { describe, expect, it } from "vitest";

import {
  assertLocationUploadAllowed,
  conflictedPropertyIds,
  type OfflineSnapshot,
} from "./offlineVault";

import type { PendingLocationCommand } from "./locationCommand";

function command(
  operationId: string,
  housingUnit: string,
): PendingLocationCommand {
  return {
    operation_id: operationId,
    housing_unit: housingUnit,
    expected_location: null,
    coordinates: [0, 0],
    source: "MANUAL",
    collection_method: "MANUAL",
    source_crs: "EPSG:4326",
    accuracy_m: null,
    queued_at: "2026-01-01T00:00:00.000Z",
  };
}

const first = command(
  "11111111-1111-4111-8111-111111111111",
  "house-a",
);

const dependent = command(
  "22222222-2222-4222-8222-222222222222",
  "house-a",
);

const independent = command(
  "33333333-3333-4333-8333-333333333333",
  "house-b",
);

function snapshot(): OfflineSnapshot {
  return {
    residents: [],
    households: [],
    queuedLocations: [first, dependent, independent],
    locationConflictIds: [first.operation_id],
  };
}

describe("persistent location conflict guard", () => {
  it("identifies the affected property", () => {
    expect([...conflictedPropertyIds(snapshot())]).toEqual([
      "house-a",
    ]);
  });

  it("blocks the conflicted operation", () => {
    expect(() =>
      assertLocationUploadAllowed(snapshot(), first),
    ).toThrow(/unresolved revision conflict/i);
  });

  it("blocks dependent operations for the same property", () => {
    expect(() =>
      assertLocationUploadAllowed(snapshot(), dependent),
    ).toThrow(/unresolved revision conflict/i);
  });

  it("permits an unrelated property", () => {
    expect(() =>
      assertLocationUploadAllowed(snapshot(), independent),
    ).not.toThrow();
  });

  it("rejects modified queued coordinates", () => {
    const changed: PendingLocationCommand = {
      ...independent,
      coordinates: [1, 1],
    };

    expect(() =>
      assertLocationUploadAllowed(snapshot(), changed),
    ).toThrow(/queued location changed/i);
  });

  it("rejects operations removed from the queue", () => {
    const current = snapshot();

    current.queuedLocations = [first, dependent];

    expect(() =>
      assertLocationUploadAllowed(current, independent),
    ).toThrow(/queued location changed/i);
  });

  it("supports older snapshots without conflict metadata", () => {
    const current = snapshot();

    delete current.locationConflictIds;

    expect(conflictedPropertyIds(current).size).toBe(0);

    expect(() =>
      assertLocationUploadAllowed(current, first),
    ).not.toThrow();
  });

  it("retains blocking after snapshot serialization", () => {
    const restored: OfflineSnapshot = JSON.parse(
      JSON.stringify(snapshot()),
    );

    expect(() =>
      assertLocationUploadAllowed(restored, dependent),
    ).toThrow(/unresolved revision conflict/i);

    expect(() =>
      assertLocationUploadAllowed(restored, independent),
    ).not.toThrow();
  });
});

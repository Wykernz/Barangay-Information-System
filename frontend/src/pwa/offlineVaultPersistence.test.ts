import { webcrypto } from "node:crypto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  assertLocationUploadAllowed,
  markQueuedLocationConflict,
  offlineSnapshotInfo,
  queueLocationCommand,
  removeQueuedLocation,
  saveOfflineSnapshot,
  unlockOfflineSnapshot,
} from "./offlineVault";

import { prepareLocationCommand } from "./locationCommand";

const PIN = "12345678";
const OWNER = "synthetic-staff";

const PROPERTY_A = "00000000-0000-4000-8000-000000000001";
const PROPERTY_B = "00000000-0000-4000-8000-000000000002";

function command(housingUnit = PROPERTY_A, longitude = 2.5) {
  return prepareLocationCommand({
    operationId: webcrypto.randomUUID(),
    housingUnit,
    expectedLocation: null,
    longitude,
    latitude: 1.25,
    source: "Synthetic persistence capture",
    collectionMethod: "Manual coordinate entry",
    accuracy: "2.5",
    queuedAt: new Date().toISOString(),
  });
}

async function prepare() {
  await saveOfflineSnapshot(OWNER, PIN, {
    residents: [],
    households: [],
  });
}

beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("indexedDB", new IDBFactory());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("encrypted IndexedDB synchronization persistence", () => {
  it("aborted preparation cannot create a copy", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      saveOfflineSnapshot(
        OWNER,
        PIN,
        { residents: [], households: [] },
        controller.signal,
      ),
    ).rejects.toThrow();
    expect(await offlineSnapshotInfo()).toBeNull();
  });

  it("cancellation during encryption preserves the previous copy", async () => {
    await prepare();
    const before = await offlineSnapshotInfo();
    const controller = new AbortController();
    const saving = saveOfflineSnapshot(
      OWNER,
      PIN,
      { residents: [{ id: "changed" }], households: [] },
      controller.signal,
    );
    controller.abort();
    await expect(saving).rejects.toThrow();
    expect(await offlineSnapshotInfo()).toEqual(before);
    expect((await unlockOfflineSnapshot(PIN)).residents).toEqual([]);
  }, 20000);
  it("retains conflict metadata after reopening the vault", async () => {
    await prepare();

    const first = command();
    const dependent = command(PROPERTY_A, 2.6);
    const independent = command(PROPERTY_B);

    await queueLocationCommand(PIN, first);
    await queueLocationCommand(PIN, dependent);
    await queueLocationCommand(PIN, independent);

    const before = await offlineSnapshotInfo();

    await markQueuedLocationConflict(PIN, first.operation_id);

    const reopened = await unlockOfflineSnapshot(PIN);

    expect(reopened.locationConflictIds).toEqual([first.operation_id]);

    expect(reopened.queuedLocations).toEqual([first, dependent, independent]);

    expect(() => assertLocationUploadAllowed(reopened, dependent)).toThrow(
      /unresolved revision conflict/i,
    );

    expect(() =>
      assertLocationUploadAllowed(reopened, independent),
    ).not.toThrow();

    expect(await offlineSnapshotInfo()).toEqual(before);
  }, 20000);

  it("removes a conflict marker with its discarded operation", async () => {
    await prepare();

    const first = command();
    const independent = command(PROPERTY_B);

    await queueLocationCommand(PIN, first);
    await queueLocationCommand(PIN, independent);

    await markQueuedLocationConflict(PIN, first.operation_id);

    const updated = await removeQueuedLocation(PIN, first.operation_id);

    expect(updated.locationConflictIds).toEqual([]);
    expect(updated.queuedLocations).toEqual([independent]);

    const reopened = await unlockOfflineSnapshot(PIN);

    expect(reopened).toEqual(updated);
  }, 20000);

  it("does not duplicate persistent conflict markers", async () => {
    await prepare();

    const first = command();

    await queueLocationCommand(PIN, first);

    await markQueuedLocationConflict(PIN, first.operation_id);

    await markQueuedLocationConflict(PIN, first.operation_id);

    const reopened = await unlockOfflineSnapshot(PIN);

    expect(reopened.locationConflictIds).toEqual([first.operation_id]);

    expect(reopened.queuedLocations).toEqual([first]);
  }, 20000);

  it("prevents silent overwrites during concurrent queue updates", async () => {
    await prepare();

    const first = command();
    const second = command(PROPERTY_B);

    const results = await Promise.allSettled([
      queueLocationCommand(PIN, first),
      queueLocationCommand(PIN, second),
    ]);

    const commands = [first, second];

    const successful = commands.filter(
      (_, index) => results[index].status === "fulfilled",
    );

    expect(successful.length).toBeGreaterThanOrEqual(1);

    const reopened = await unlockOfflineSnapshot(PIN);

    const storedIds = (reopened.queuedLocations ?? []).map(
      (item) => item.operation_id,
    );

    expect(storedIds.sort()).toEqual(
      successful.map((item) => item.operation_id).sort(),
    );

    for (let index = 0; index < results.length; index++) {
      if (results[index].status === "rejected") {
        await queueLocationCommand(PIN, commands[index]);
      }
    }

    const final = await unlockOfflineSnapshot(PIN);

    expect(
      final.queuedLocations?.map((item) => item.operation_id).sort(),
    ).toEqual(commands.map((item) => item.operation_id).sort());
  }, 20000);

  it("prevents concurrent preparation from silently replacing another copy", async () => {
    const results = await Promise.allSettled([
      saveOfflineSnapshot("synthetic-owner-a", PIN, {
        residents: [],
        households: [],
      }),
      saveOfflineSnapshot("synthetic-owner-b", PIN, {
        residents: [],
        households: [],
      }),
    ]);

    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);

    const expectedOwner =
      results[0].status === "fulfilled"
        ? "synthetic-owner-a"
        : "synthetic-owner-b";

    expect((await offlineSnapshotInfo())?.owner).toBe(expectedOwner);
  }, 20000);
});

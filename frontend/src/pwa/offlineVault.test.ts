import { webcrypto } from "node:crypto";
import { beforeAll, expect, test, vi } from "vitest";
import {
  MAX_OFFLINE_AGE_MS,
  openSnapshot,
  sealSnapshot,
  snapshotExpired,
  validOfflinePin,
} from "./offlineVault";
import { prepareLocationCommand } from "./locationCommand";

beforeAll(() => vi.stubGlobal("crypto", webcrypto));

test("PIN requires 8 to 16 digits and expiry is bounded to seven days", () => {
  expect(validOfflinePin("12345678")).toBe(true);
  expect(validOfflinePin("1234567")).toBe(false);
  expect(validOfflinePin("1234567a")).toBe(false);
  expect(snapshotExpired(1000, 999)).toBe(false);
  expect(snapshotExpired(1000, 1000)).toBe(true);
});

test("encrypted snapshot opens only with its PIN and unchanged owner/expiry", async () => {
  const snapshot = {
    residents: [{ id: "synthetic-r", name: "Synthetic Resident" }],
    households: [{ id: "synthetic-h", name: "Synthetic Household" }],
  };
  const envelope = await sealSnapshot(
    "synthetic-staff",
    "12345678",
    snapshot,
    1000,
  );
  expect(envelope.expiresAt).toBe(1000 + MAX_OFFLINE_AGE_MS);
  expect(JSON.stringify(envelope)).not.toContain("Synthetic Resident");
  await expect(openSnapshot(envelope, "12345678", 1001)).resolves.toEqual(
    snapshot,
  );
  await expect(openSnapshot(envelope, "87654321", 1001)).rejects.toThrow();
  await expect(
    openSnapshot({ ...envelope, owner: "other" }, "12345678", 1001),
  ).rejects.toThrow();
  await expect(
    openSnapshot(envelope, "12345678", envelope.expiresAt),
  ).rejects.toThrow(/expired/);
});

test("PIN work cannot reveal a copy that expires before decryption finishes", async () => {
  const envelope = await sealSnapshot(
    "synthetic-staff",
    "12345678",
    { residents: [], households: [] },
    1000,
  );
  const now = vi
    .spyOn(Date, "now")
    .mockReturnValueOnce(1001)
    .mockReturnValueOnce(envelope.expiresAt);
  try {
    await expect(openSnapshot(envelope, "12345678")).rejects.toThrow(/expired/);
  } finally {
    now.mockRestore();
  }
});

test("queued coordinates stay encrypted and keep the original seven-day expiry", async () => {
  const command = prepareLocationCommand({
    operationId: "00000000-0000-4000-8000-000000000001",
    housingUnit: "00000000-0000-4000-8000-000000000002",
    expectedLocation: null,
    longitude: 124.1,
    latitude: 12.3,
    source: "Synthetic capture",
    collectionMethod: "Manual coordinate entry",
    accuracy: "2.5",
    queuedAt: "2026-12-05T00:00:00Z",
  });
  const initial = await sealSnapshot(
    "synthetic-staff",
    "12345678",
    { residents: [], households: [] },
    1000,
  );
  const queued = await sealSnapshot(
    "synthetic-staff",
    "12345678",
    { residents: [], households: [], queuedLocations: [command] },
    2000,
    initial.expiresAt,
  );
  expect(queued.expiresAt).toBe(initial.expiresAt);
  expect(JSON.stringify(queued)).not.toContain("Synthetic capture");
  expect(
    (await openSnapshot(queued, "12345678", 2001)).queuedLocations,
  ).toEqual([command]);
  await expect(
    sealSnapshot(
      "synthetic-staff",
      "12345678",
      { residents: [], households: [] },
      2000,
      1999,
    ),
  ).rejects.toThrow(/expiry/);
});

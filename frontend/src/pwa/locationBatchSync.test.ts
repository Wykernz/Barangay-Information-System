import { describe, expect, it, vi } from "vitest";

import {
  BatchSyncInterrupted,
  synchronizeLocationBatch,
} from "./locationBatchSync";

const operations = [
  { operation_id: "a1", housing_unit: "house-a" },
  { operation_id: "b1", housing_unit: "house-b" },
  { operation_id: "b2", housing_unit: "house-b" },
  { operation_id: "c1", housing_unit: "house-c" },
];

const conflict = new Error("Revision conflict");
const networkFailure = new Error("Network unavailable");

function setup() {
  return {
    operations,
    selectedIds: operations.map(
      (operation) => operation.operation_id,
    ),
    ensureActive: vi.fn(),
    upload: vi.fn(async (_operation) => {}),
    confirm: vi.fn(async (_operation) => {}),
    isConflict: (error: unknown) => error === conflict,
    onConflict: vi.fn(async (_operation) => {}),
    onProgress: vi.fn(),
  };
}

describe("independent location synchronization", () => {
  it("uploads and confirms all successful operations", async () => {
    const options = setup();

    const result = await synchronizeLocationBatch(options);

    expect(result.uploaded).toEqual([
      "a1",
      "b1",
      "b2",
      "c1",
    ]);

    expect(result.remaining).toEqual([]);
    expect(options.confirm).toHaveBeenCalledTimes(4);
  });

  it("isolates conflicts and continues unrelated properties", async () => {
    const options = setup();

    options.upload.mockImplementation(async (operation) => {
      if (operation.operation_id === "b1") {
        throw conflict;
      }
    });

    const result = await synchronizeLocationBatch(options);

    expect(result.uploaded).toEqual(["a1", "c1"]);
    expect(result.conflicts).toEqual(["b1"]);
    expect(result.blocked).toEqual(["b2"]);
    expect(result.remaining).toEqual(["b1", "b2"]);

    expect(options.upload).not.toHaveBeenCalledWith(
      operations[2],
    );

    expect(options.confirm).toHaveBeenCalledTimes(2);
  });

  it("stops after a network failure", async () => {
    const options = setup();

    options.upload.mockImplementation(async (operation) => {
      if (operation.operation_id === "b1") {
        throw networkFailure;
      }
    });

    await expect(
      synchronizeLocationBatch(options),
    ).rejects.toMatchObject({
      result: {
        uploaded: ["a1"],
        remaining: ["b1", "b2", "c1"],
        stopped: true,
      },
    });

    expect(options.upload).toHaveBeenCalledTimes(2);
  });

  it("stops after a permission failure", async () => {
    const options = setup();

    options.upload.mockRejectedValue(
      new Error("Permission denied"),
    );

    await expect(
      synchronizeLocationBatch(options),
    ).rejects.toBeInstanceOf(BatchSyncInterrupted);

    expect(options.upload).toHaveBeenCalledTimes(1);
    expect(options.confirm).not.toHaveBeenCalled();
  });

  it("retains an operation when local confirmation fails", async () => {
    const options = setup();

    options.confirm.mockRejectedValue(
      new Error("Encrypted storage unavailable"),
    );

    await expect(
      synchronizeLocationBatch(options),
    ).rejects.toMatchObject({
      result: {
        uploaded: [],
        remaining: ["a1", "b1", "b2", "c1"],
        stopped: true,
      },
    });

    expect(options.upload).toHaveBeenCalledTimes(1);
  });

  it("does not upload when the screen is locked", async () => {
    const options = setup();

    options.ensureActive.mockImplementation(() => {
      throw new Error("Screen locked");
    });

    await expect(
      synchronizeLocationBatch(options),
    ).rejects.toBeInstanceOf(BatchSyncInterrupted);

    expect(options.upload).not.toHaveBeenCalled();
  });

  it("preserves stored operation order", async () => {
    const options = setup();

    options.selectedIds = ["c1", "a1"];

    const result = await synchronizeLocationBatch(options);

    expect(result.uploaded).toEqual(["a1", "c1"]);
  });

  it("rejects a changed queue before uploading", async () => {
    const options = setup();

    options.selectedIds = ["missing-operation"];

    await expect(
      synchronizeLocationBatch(options),
    ).rejects.toBeInstanceOf(BatchSyncInterrupted);

    expect(options.upload).not.toHaveBeenCalled();
  });
});

describe("persistent property synchronization safeguards", () => {
  it("persistent property blocks survive separate batches", async () => {
    const options = setup();

    const result = await synchronizeLocationBatch({
      ...options,
      blockedPropertyIds: ["house-b"],
    });

    expect(result.uploaded).toEqual(["a1", "c1"]);
    expect(result.blocked).toEqual(["b1", "b2"]);
    expect(result.remaining).toEqual(["b1", "b2"]);

    expect(options.upload).toHaveBeenCalledTimes(2);
    expect(options.confirm).toHaveBeenCalledTimes(2);
  });

  it("blocks individual uploads for unresolved properties", async () => {
    const options = setup();

    const result = await synchronizeLocationBatch({
      ...options,
      selectedIds: ["b2"],
      blockedPropertyIds: ["house-b"],
    });

    expect(result.uploaded).toEqual([]);
    expect(result.blocked).toEqual(["b2"]);
    expect(result.remaining).toEqual(["b2"]);

    expect(options.upload).not.toHaveBeenCalled();
    expect(options.confirm).not.toHaveBeenCalled();
  });

  it("rejects duplicate operation identifiers before uploading", async () => {
    const options = setup();

    await expect(
      synchronizeLocationBatch({
        ...options,
        operations: [...operations, operations[0]],
      }),
    ).rejects.toThrow();

    expect(options.upload).not.toHaveBeenCalled();
    expect(options.confirm).not.toHaveBeenCalled();
  });
});

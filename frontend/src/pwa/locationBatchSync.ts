export type QueuedOperation = {
  operation_id: string;
  housing_unit: string;
};

export type BatchSyncResult = {
  uploaded: string[];
  conflicts: string[];
  blocked: string[];
  remaining: string[];
  stopped: boolean;
};

export type BatchSyncOptions<T extends QueuedOperation> = {
  operations: readonly T[];
  selectedIds: readonly string[];
  blockedPropertyIds?: readonly string[];
  ensureActive: () => void;
  upload: (operation: T) => Promise<void>;
  confirm: (operation: T) => Promise<void>;
  isConflict: (error: unknown) => boolean;
  onConflict: (operation: T) => Promise<void>;
  onProgress?: (result: BatchSyncResult) => void;
};

export class BatchSyncInterrupted extends Error {
  readonly result: BatchSyncResult;
  readonly originalError: unknown;

  constructor(
    result: BatchSyncResult,
    originalError: unknown,
  ) {
    super(
      originalError instanceof Error
        ? originalError.message
        : "Synchronization interrupted.",
    );

    this.name = "BatchSyncInterrupted";
    this.result = result;
    this.originalError = originalError;
  }
}

export async function synchronizeLocationBatch<
  T extends QueuedOperation,
>(
  options: BatchSyncOptions<T>,
): Promise<BatchSyncResult> {
  const selected = new Set(options.selectedIds);

  const operations = options.operations.filter(
    (operation) => selected.has(operation.operation_id),
  );

  const uploaded = new Set<string>();
  const conflicts = new Set<string>();
  const blocked = new Set<string>();
  const blockedProperties = new Set<string>(
    options.blockedPropertyIds ?? [],
  );

  function result(stopped = false): BatchSyncResult {
    return {
      uploaded: [...uploaded],
      conflicts: [...conflicts],
      blocked: [...blocked],
      remaining: operations
        .filter(
          (operation) => !uploaded.has(operation.operation_id),
        )
        .map((operation) => operation.operation_id),
      stopped,
    };
  }

  function report() {
    options.onProgress?.(result());
  }

  try {
    options.ensureActive();

    const uniqueIds = new Set(
      options.operations.map((item) => item.operation_id),
    );

    if (
      uniqueIds.size !== options.operations.length ||
      operations.length !== selected.size
    ) {
      throw new Error(
        "The encrypted queue changed. Review the queue again.",
      );
    }

    for (const operation of operations) {
      options.ensureActive();

      const operationId = operation.operation_id;
      const propertyId = operation.housing_unit;

      if (blockedProperties.has(propertyId)) {
        blocked.add(operationId);
        report();
        continue;
      }

      try {
        await options.upload(operation);
      } catch (error) {
        options.ensureActive();

        if (!options.isConflict(error)) {
          throw error;
        }

        conflicts.add(operationId);
        blockedProperties.add(propertyId);

        await options.onConflict(operation);

        options.ensureActive();
        report();

        continue;
      }

      options.ensureActive();

      // Remove an encrypted command only after
      // the server confirms successful persistence.
      await options.confirm(operation);

      uploaded.add(operationId);

      options.ensureActive();
      report();
    }

    return result();
  } catch (error) {
    throw new BatchSyncInterrupted(
      result(true),
      error,
    );
  }
}
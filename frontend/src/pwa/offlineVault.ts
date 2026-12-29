import type { RecordRow } from "../demo/catalog";
import { announceLifecycleChange } from "./lifecycle";
import {
  prepareLocationCommand,
  type PendingLocationCommand,
} from "./locationCommand";

const DATABASE = "bims-offline-vault";
const STORE = "snapshots";
const KEY = "staff-registry";
export const MAX_OFFLINE_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export type OfflineSnapshot = {
  residents: RecordRow[];
  households: RecordRow[];
  housingUnits?: RecordRow[];
  housingRevisionIds?: Record<string, string>;
  housingRevisionStatus?: "available" | "unavailable";
  queuedLocations?: PendingLocationCommand[];
  locationConflictIds?: string[];
};
type Envelope = {
  key: string;
  owner: string;
  createdAt: number;
  expiresAt: number;
  failedAttempts: number;
  salt: number[];
  iv: number[];
  ciphertext: number[];
};

export function validOfflinePin(pin: string): boolean {
  return /^[0-9]{8,}$/.test(pin) && pin.length <= 16;
}

export function snapshotExpired(expiresAt: number, now = Date.now()): boolean {
  return !Number.isFinite(expiresAt) || now >= expiresAt;
}

async function keyFromPin(pin: string, salt: Uint8Array): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(pin),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: salt as BufferSource,
      iterations: 600000,
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function sealSnapshot(
  owner: string,
  pin: string,
  snapshot: OfflineSnapshot,
  now = Date.now(),
  expiry = now + MAX_OFFLINE_AGE_MS,
): Promise<Envelope> {
  if (!owner || !validOfflinePin(pin))
    throw new Error("An eight-digit PIN is required.");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const expiresAt = expiry;
  if (snapshotExpired(expiresAt, now) || expiresAt > now + MAX_OFFLINE_AGE_MS)
    throw new Error("Offline expiry is invalid.");
  const key = await keyFromPin(pin, salt);
  const payload = new TextEncoder().encode(JSON.stringify(snapshot));
  const aad = new TextEncoder().encode(`${owner}:${expiresAt}`);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aad },
    key,
    payload,
  );
  return {
    key: KEY,
    owner,
    createdAt: now,
    expiresAt,
    failedAttempts: 0,
    salt: [...salt],
    iv: [...iv],
    ciphertext: [...new Uint8Array(ciphertext)],
  };
}

export async function openSnapshot(
  envelope: Envelope,
  pin: string,
  now?: number,
): Promise<OfflineSnapshot> {
  if (snapshotExpired(envelope.expiresAt, now ?? Date.now()))
    throw new Error("Offline copy expired.");
  if (!validOfflinePin(pin)) throw new Error("Invalid PIN.");
  const key = await keyFromPin(pin, new Uint8Array(envelope.salt));
  const plaintext = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: new Uint8Array(envelope.iv),
      additionalData: new TextEncoder().encode(
        `${envelope.owner}:${envelope.expiresAt}`,
      ),
    },
    key,
    new Uint8Array(envelope.ciphertext),
  );
  // Crypto work can outlast the remaining validity of a nearly expired copy.
  if (snapshotExpired(envelope.expiresAt, now ?? Date.now()))
    throw new Error("Offline copy expired.");
  const parsed: unknown = JSON.parse(new TextDecoder().decode(plaintext));
  if (
    !parsed ||
    typeof parsed !== "object" ||
    !Array.isArray((parsed as OfflineSnapshot).residents) ||
    !Array.isArray((parsed as OfflineSnapshot).households)
  )
    throw new Error("Offline copy is invalid.");
  return parsed as OfflineSnapshot;
}

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE))
        request.result.createObjectStore(STORE, { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readEnvelope(): Promise<Envelope | undefined> {
  if (!globalThis.indexedDB) return undefined;
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const request = db
        .transaction(STORE, "readonly")
        .objectStore(STORE)
        .get(KEY);
      request.onsuccess = () => resolve(request.result as Envelope | undefined);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

async function writeEnvelope(
  envelope: Envelope,
  expected?: Envelope,
): Promise<void> {
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      const request = store.get(KEY);
      let written = false;

      request.onsuccess = () => {
        const current = request.result as Envelope | undefined;

        const unchanged = expected ? sameEnvelope(current, expected) : !current;

        if (!unchanged) return;

        store.put(envelope);
        written = true;
      };

      tx.oncomplete = () => {
        if (written) {
          resolve();
        } else {
          reject(
            new Error("Offline copy changed during preparation. Try again."),
          );
        }
      };
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

function sameEnvelope(left: Envelope | undefined, right: Envelope): boolean {
  return Boolean(
    left &&
    left.owner === right.owner &&
    left.createdAt === right.createdAt &&
    left.expiresAt === right.expiresAt &&
    left.iv.join() === right.iv.join() &&
    left.ciphertext.join() === right.ciphertext.join(),
  );
}

async function updateIfCurrent(
  expected: Envelope,
  failedAttempts: number | null,
  replacement?: Envelope,
): Promise<boolean> {
  const db = await database();
  try {
    return await new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      const request = store.get(KEY);
      let matched = false;
      let invalidated = false;
      request.onsuccess = () => {
        const current = request.result as Envelope | undefined;
        matched = sameEnvelope(current, expected);
        if (matched && snapshotExpired(current!.expiresAt)) {
          store.delete(KEY);
          invalidated = true;
          matched = false;
        }
        if (!matched) return;
        if (failedAttempts === null) {
          store.delete(KEY);
          invalidated = true;
        } else store.put(replacement ?? { ...current, failedAttempts });
      };
      tx.oncomplete = () => {
        if (invalidated) announceLifecycleChange("offline-copy");
        resolve(matched);
      };
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

function validateLocationCommand(
  command: PendingLocationCommand,
): PendingLocationCommand {
  const validated = prepareLocationCommand({
    operationId: command.operation_id,
    housingUnit: command.housing_unit,
    expectedLocation: command.expected_location,
    longitude: command.coordinates[0],
    latitude: command.coordinates[1],
    source: command.source,
    collectionMethod: command.collection_method,
    accuracy: command.accuracy_m ?? "",
    queuedAt: command.queued_at,
  });
  if (command.source_crs !== "EPSG:4326")
    throw new Error("Only WGS84 location commands may be queued.");
  return validated;
}

async function replaceSnapshot(
  original: Envelope,
  pin: string,
  snapshot: OfflineSnapshot,
): Promise<void> {
  const now = Date.now();
  const replacement = await sealSnapshot(
    original.owner,
    pin,
    snapshot,
    now,
    original.expiresAt,
  );
  replacement.createdAt = original.createdAt;
  if (!(await updateIfCurrent(original, 0, replacement)))
    throw new Error("Offline copy changed. Unlock it again.");
}

export async function queueLocationCommand(
  pin: string,
  command: PendingLocationCommand,
): Promise<void> {
  const original = await readEnvelope();
  if (!original)
    throw new Error("Prepare an offline copy before collecting locations.");
  const snapshot = await unlockOfflineSnapshot(pin);
  const validated = validateLocationCommand(command);

  if (conflictedPropertyIds(snapshot).has(validated.housing_unit)) {
    throw new Error(
      "This property has an unresolved location conflict. Review it before collecting another location.",
    );
  }

  if (
    snapshot.queuedLocations?.some(
      (item) => item.operation_id === validated.operation_id,
    )
  )
    throw new Error("Location operation is already queued.");
  await replaceSnapshot(original, pin, {
    ...snapshot,
    queuedLocations: [...(snapshot.queuedLocations ?? []), validated],
  });
}

export function conflictedPropertyIds(snapshot: OfflineSnapshot): Set<string> {
  const conflicts = new Set(snapshot.locationConflictIds ?? []);

  return new Set(
    (snapshot.queuedLocations ?? [])
      .filter((item) => conflicts.has(item.operation_id))
      .map((item) => item.housing_unit),
  );
}

export function assertLocationUploadAllowed(
  snapshot: OfflineSnapshot,
  command: PendingLocationCommand,
): void {
  const current = snapshot.queuedLocations?.find(
    (item) => item.operation_id === command.operation_id,
  );

  if (!current || JSON.stringify(current) !== JSON.stringify(command)) {
    throw new Error("Queued location changed. Review again.");
  }

  if (conflictedPropertyIds(snapshot).has(command.housing_unit)) {
    throw new Error(
      "This property has an unresolved revision conflict. Review it before uploading.",
    );
  }
}

export async function markQueuedLocationConflict(
  pin: string,
  operationId: string,
): Promise<OfflineSnapshot> {
  const original = await readEnvelope();

  if (!original) {
    throw new Error("Offline copy is unavailable.");
  }

  const snapshot = await unlockOfflineSnapshot(pin);

  if (
    !snapshot.queuedLocations?.some((item) => item.operation_id === operationId)
  ) {
    throw new Error("Queued location is unavailable.");
  }

  const updated: OfflineSnapshot = {
    ...snapshot,
    locationConflictIds: [
      ...new Set([...(snapshot.locationConflictIds ?? []), operationId]),
    ],
  };

  await replaceSnapshot(original, pin, updated);

  return updated;
}

export async function removeQueuedLocation(
  pin: string,
  operationId: string,
): Promise<OfflineSnapshot> {
  const original = await readEnvelope();
  if (!original) throw new Error("Offline copy is unavailable.");
  const snapshot = await unlockOfflineSnapshot(pin);
  if (
    !snapshot.queuedLocations?.some((item) => item.operation_id === operationId)
  )
    throw new Error("Queued location is unavailable.");
  const updated: OfflineSnapshot = {
    ...snapshot,
    queuedLocations: snapshot.queuedLocations.filter(
      (item) => item.operation_id !== operationId,
    ),
    locationConflictIds: (snapshot.locationConflictIds ?? []).filter(
      (id) => id !== operationId,
    ),
  };

  await replaceSnapshot(original, pin, updated);

  return updated;
}

export async function clearOfflineSnapshot(): Promise<void> {
  if (!globalThis.indexedDB) return;
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(KEY);
      tx.oncomplete = () => {
        announceLifecycleChange("offline-copy");
        resolve();
      };
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function offlineSnapshotInfo(): Promise<Pick<
  Envelope,
  "owner" | "expiresAt"
> | null> {
  const envelope = await readEnvelope();
  if (!envelope) return null;
  if (snapshotExpired(envelope.expiresAt)) {
    await updateIfCurrent(envelope, null);
    return null;
  }
  return { owner: envelope.owner, expiresAt: envelope.expiresAt };
}

export async function saveOfflineSnapshot(
  owner: string,
  pin: string,
  snapshot: OfflineSnapshot,
  signal?: AbortSignal,
): Promise<void> {
  signal?.throwIfAborted();
  const current = await readEnvelope();
  if (current && !snapshotExpired(current.expiresAt)) {
    if (current.owner !== owner)
      throw new Error("Remove the other staff account's offline copy first.");
    const existing = await unlockOfflineSnapshot(pin);
    if (existing.queuedLocations?.length)
      throw new Error(
        "Review queued locations before replacing this offline copy.",
      );
    const replacement = await sealSnapshot(owner, pin, snapshot);
    signal?.throwIfAborted();
    if (!(await updateIfCurrent(current, 0, replacement)))
      throw new Error("Offline copy changed during preparation. Try again.");
    announceLifecycleChange("offline-copy");
    return;
  }
  const prepared = await sealSnapshot(owner, pin, snapshot);
  signal?.throwIfAborted();
  await writeEnvelope(prepared, current);
  announceLifecycleChange("offline-copy");
}

async function reservePinAttempt(expected: Envelope): Promise<number> {
  const db = await database();
  try {
    const result = await new Promise<number | "removed" | "expired" | "limit">(
      (resolve, reject) => {
        const tx = db.transaction(STORE, "readwrite");
        const store = tx.objectStore(STORE);
        const request = store.get(KEY);
        let outcome: number | "removed" | "expired" | "limit" = "removed";
        request.onsuccess = () => {
          const current = request.result as Envelope | undefined;
          if (!sameEnvelope(current, expected)) return;
          if (snapshotExpired(current!.expiresAt)) {
            store.delete(KEY);
            outcome = "expired";
            return;
          }
          if ((current!.failedAttempts ?? 0) >= 5) {
            store.delete(KEY);
            outcome = "limit";
            return;
          }
          outcome = (current!.failedAttempts ?? 0) + 1;
          store.put({ ...current, failedAttempts: outcome });
        };
        tx.oncomplete = () => resolve(outcome);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      },
    );
    if (result === "removed")
      throw new Error("Offline copy was removed during unlock.");
    if (result === "expired")
      throw new Error("Offline copy expired and was removed.");
    if (result === "limit")
      throw new Error(
        "Offline copy removed after five failed unlock attempts.",
      );
    return result;
  } finally {
    db.close();
  }
}

export async function unlockOfflineSnapshot(
  pin: string,
): Promise<OfflineSnapshot> {
  const envelope = await readEnvelope();
  if (!envelope) throw new Error("No offline copy is available.");
  if (snapshotExpired(envelope.expiresAt)) {
    await updateIfCurrent(envelope, null);
    throw new Error("Offline copy expired and was removed.");
  }
  const reservedAttempt = await reservePinAttempt(envelope);
  try {
    const snapshot = await openSnapshot(envelope, pin);
    // Sign-out or owner reconciliation can remove the copy during slow PIN work.
    // Never restore that copy with a stale failed-attempt write or reveal it.
    if (!(await updateIfCurrent(envelope, 0)))
      throw new Error("Offline copy was removed during unlock.");
    return snapshot;
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === "Offline copy was removed during unlock."
    )
      throw error;
    if (snapshotExpired(envelope.expiresAt)) {
      await updateIfCurrent(envelope, null);
      throw new Error("Offline copy expired and was removed.");
    }
    if (reservedAttempt >= 5) {
      await updateIfCurrent(envelope, null);
      throw new Error(
        "Offline copy removed after five failed unlock attempts.",
      );
    }
    if (!sameEnvelope(await readEnvelope(), envelope))
      throw new Error("Offline copy was removed during unlock.");
    throw new Error("PIN is incorrect or the offline copy is damaged.");
  }
}

export async function reconcileOfflineOwner(
  owner: string | null,
  signal?: AbortSignal,
): Promise<void> {
  const envelope = await readEnvelope();
  signal?.throwIfAborted();

  if (!envelope) return;

  if (snapshotExpired(envelope.expiresAt) || envelope.owner !== owner) {
    await updateIfCurrent(envelope, null);
  }
}

import type { RecordRow } from "../demo/catalog";

const DATABASE = "bims-offline-vault";
const STORE = "snapshots";
const KEY = "staff-registry";
export const MAX_OFFLINE_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export type OfflineSnapshot = {
  residents: RecordRow[];
  households: RecordRow[];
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
): Promise<Envelope> {
  if (!owner || !validOfflinePin(pin))
    throw new Error("An eight-digit PIN is required.");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const expiresAt = now + MAX_OFFLINE_AGE_MS;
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

async function writeEnvelope(envelope: Envelope): Promise<void> {
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(envelope);
      tx.oncomplete = () => resolve();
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
): Promise<boolean> {
  const db = await database();
  try {
    return await new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      const request = store.get(KEY);
      let matched = false;
      request.onsuccess = () => {
        const current = request.result as Envelope | undefined;
        matched = sameEnvelope(current, expected);
        if (matched && snapshotExpired(current!.expiresAt)) {
          store.delete(KEY);
          matched = false;
        }
        if (!matched) return;
        if (failedAttempts === null) store.delete(KEY);
        else store.put({ ...current, failedAttempts });
      };
      tx.oncomplete = () => resolve(matched);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function clearOfflineSnapshot(): Promise<void> {
  if (!globalThis.indexedDB) return;
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(KEY);
      tx.oncomplete = () => resolve();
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
    await clearOfflineSnapshot();
    return null;
  }
  return { owner: envelope.owner, expiresAt: envelope.expiresAt };
}

export async function saveOfflineSnapshot(
  owner: string,
  pin: string,
  snapshot: OfflineSnapshot,
): Promise<void> {
  await writeEnvelope(await sealSnapshot(owner, pin, snapshot));
}

export async function unlockOfflineSnapshot(
  pin: string,
): Promise<OfflineSnapshot> {
  const envelope = await readEnvelope();
  if (!envelope) throw new Error("No offline copy is available.");
  if (snapshotExpired(envelope.expiresAt)) {
    await clearOfflineSnapshot();
    throw new Error("Offline copy expired and was removed.");
  }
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
    if ((envelope.failedAttempts ?? 0) >= 4) {
      await updateIfCurrent(envelope, null);
      throw new Error(
        "Offline copy removed after five failed unlock attempts.",
      );
    }
    if (!(await updateIfCurrent(envelope, (envelope.failedAttempts ?? 0) + 1)))
      throw new Error("Offline copy was removed during unlock.");
    throw new Error("PIN is incorrect or the offline copy is damaged.");
  }
}

export async function reconcileOfflineOwner(
  owner: string | null,
): Promise<void> {
  const info = await offlineSnapshotInfo();
  if (info && info.owner !== owner) await clearOfflineSnapshot();
}

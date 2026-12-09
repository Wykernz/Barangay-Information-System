// Signals contain no account names, record identifiers, PINs or payloads.
// The API and encrypted vault remain the authorities for access.
type LifecycleChange = "session" | "offline-copy";
const prefix = "bims-lifecycle-";

export function announceLifecycleChange(change: LifecycleChange): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(prefix + change));
  try {
    window.localStorage.setItem(prefix + change, crypto.randomUUID());
  } catch {
    // Storage restrictions must not prevent local locking or sign-out.
  }
}

export function watchLifecycleChange(
  change: LifecycleChange,
  listener: () => void,
): () => void {
  const key = prefix + change;
  const storage = (event: StorageEvent) => {
    if (event.key === key || event.key === null) listener();
  };
  window.addEventListener(key, listener);
  window.addEventListener("storage", storage);
  return () => {
    window.removeEventListener(key, listener);
    window.removeEventListener("storage", storage);
  };
}

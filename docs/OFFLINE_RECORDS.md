# Read-only offline registry copy

Staff may explicitly prepare a limited resident and household list in the
Field workspace while signed in and connected to the protected APIs. The app
requires a browser secure context with Web Crypto before preparing the copy.
asks staff to confirm that the phone has a system screen lock and set an 8–16
digit app PIN. A PWA cannot inspect or enforce the operating-system screen
lock, so device management must verify it before use.

The browser stores one AES-GCM encrypted IndexedDB copy per origin, with a
random salt and IV. PBKDF2-SHA-256 derives the key from the PIN with 600,000
iterations. The key is not persisted. Only reference, name, purok and status
fields from the authorized resident and household list APIs are saved. No
photos, health/complaint records, map points or edits are stored. Five failed
unlock attempts erase the copy. A compromised device can copy browser storage
and attack a low-entropy PIN offline, so the system screen lock and managed
device policy remain essential.

The copy expires seven days after preparation and is erased when opened after
expiry. The decrypt path rechecks expiry after PIN work. While the offline view
is open, it checks expiry every 30 seconds and immediately on return from the
background. Unlocks crossing a background transition remain locked.
It is cleared on sign-out and when an online session check reports no
authorized staff session, a health-only role, or a different staff account.
The app rechecks session access on reconnect, when visible, and every 60
seconds while online. Revocation cannot reach a disconnected phone before it
reconnects. Offline expiry depends on the phone's clock and cannot defend
against deliberate clock rollback on a compromised device.

Offline viewing requires the PIN and locks when the page is hidden. It is
read-only; all writes still require the server. Browser storage may also be
deleted early by the user, device, or browser. This is not an offline operation
queue or sync engine.

The synthetic Edge browser check covers encrypted storage, offline PIN unlock,
purge on online revocation, and immediate foreground expiry. Native
iPhone/Android PIN, expiry, reconnect
and device-loss acceptance remains pending. No real resident data should be
used before those tests and deployment review.

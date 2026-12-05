# Encrypted offline registry copy and house-location queue

The five-attempt local PIN limit now reserves attempts in an IndexedDB
transaction before key derivation. The fifth failed PIN erases the envelope;
the offline screen removes its unlock form immediately. This prevents
simultaneous browser attempts from overwriting one another's counter, but
cannot prevent offline guessing if a compromised device exposes encrypted
browser storage. Managed screen lock and device acceptance remain required.

Preparation now also requests current location revision UUIDs for the
housing-unit references already being copied. Only unique valid revision IDs
are kept, under the same encryption and expiry. The offline form attaches the
prepared ID as `expected_location` for a correction. If the GIS read is denied
or unavailable, it is labeled unavailable and a new command uses `null`;
the server's 409 check remains authoritative. Current database coordinates
and verification status are not added by this revision lookup.

The offline house form can propose a single current browser device position
with reported accuracy. A proposal is not saved or queued until staff review
the point, choose the prepared housing-unit reference and confirm with the app
PIN. Manual coordinate changes clear the GPS provenance and accuracy. Device
permission denial, timeout, invalid values and late callbacks after the app
is hidden cannot create a queued command. Real phone and field accuracy
acceptance remain pending.

Staff may request a bounded foreground retry for one queued point from the
sync screen. It checks readiness and staff access before each attempt, waits
briefly for transient failures, and stops after three attempts, a conflict,
permission denial, expiry or screen lock. The operation UUID and expected
revision stay fixed. No PIN or retry schedule is stored for background use.

The `/field/sync` screen checks primary-database reachability and can upload
the encrypted queue in order after the staff owner reauthenticates. A failed
readiness probe does not consume commands. A 409 stops the batch and compares
the queued point with the protected current revision, then leaves the command
for staff retry or discard. The browser check confirms that the queue survives
an offline app restart.

2026-12-05 update: the user approved storing queued housing-unit IDs and
coordinates under the same seven-day app-PIN policy. The prepared copy now
includes minimal housing-unit references when accessible. Staff can collect
an unverified known WGS84 point while offline, or queue a reviewed property
pin while the property editor is open. The command keeps its operation UUID,
expected revision, source and collection time inside the encrypted envelope.
The original expiry is retained when a command is added or removed. A pending
command prevents replacement of the copy. After reconnection, Field workspace
revalidates staff access and supports one-at-a-time manual upload. A confirmed
success removes the item; a 409 or network failure keeps it. There is no
automatic retry, background sync, offline map preview or merge policy.

Staff may explicitly prepare a limited resident and household list in the
Field workspace while signed in and connected to the protected APIs. The app
requires a browser secure context with Web Crypto before preparing the copy.
It asks staff to confirm that the phone has a system screen lock and set an 8–16
digit app PIN. A PWA cannot inspect or enforce the operating-system screen
lock, so device management must verify it before use.

The browser stores one AES-GCM encrypted IndexedDB copy per origin, with a
random salt and IV. PBKDF2-SHA-256 derives the key from the PIN with 600,000
iterations. The key is not persisted. Only reference, name, purok and status
fields from the authorized resident and household list APIs are saved. The
approved location queue may also hold minimal housing-unit references and
unverified coordinates. No photos or health/complaint records are stored. Five failed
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

Offline viewing requires the PIN and locks when the page is hidden. Resident
and household lists remain read-only; location writes still require the server.
Browser storage may also be deleted early by the user, device, or browser.

The synthetic Edge browser check covers encrypted storage, offline PIN unlock,
manual location upload, purge on online revocation, and immediate foreground
expiry. Native
iPhone/Android PIN, expiry, reconnect
and device-loss acceptance remains pending. No real resident data should be
used before those tests and deployment review.

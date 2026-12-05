# Android phone acceptance record

2026-12-03. Target: Android Chrome on a physical phone. Status: **pending**.
The responsive browser checks at 320/390/768/1280px passed; they do not replace
physical-phone testing. The user confirmed on 2026-12-04 that both Android and
iPhone are required acceptance targets; the iPhone procedure is in
`IOS_ACCEPTANCE.md`.

Prerequisites: a trusted HTTPS LAN origin that opens on the phone, a synthetic
staff test account with the necessary permissions, GIS/PostGIS enabled, and
synthetic housing units only. Do not send credentials, resident data, or photos
in the test report.

1. Open the HTTPS origin in Chrome. Record whether the certificate is trusted,
   sign-in works, and the app can be installed to the home screen.
2. Open the property map. Confirm controls fit portrait and landscape screens,
   touch targets work, and neither the page nor property editor overflows.
3. Select a synthetic housing unit. Place and drag its house pin; review the
   coordinates, source and unverified-save action. Confirm no save happens
   until the action is selected.
4. Enter synthetic WGS84 latitude and longitude. Confirm an invalid value is
   rejected, a valid value moves the map preview, and changing the input after
   preview disables save until preview is repeated.
5. Allow then deny device location in separate attempts. Confirm the proposed
   point shows reported accuracy, denial leaves manual entry available, and
   browser GPS never saves automatically.
6. Save one synthetic unverified revision, reload, and confirm its location and
   provenance remain visible. Correct it once, then check the old revision is
   still in history. Verify only through an authorized account.
7. With a screen lock enabled, explicitly prepare a synthetic resident and
   household list using an app PIN. Disconnect and reopen the app. Confirm the
   list is hidden until PIN unlock, is read-only, and locks when backgrounded.
   Confirm offline edits and unsent field changes are unavailable. Reconnect
   and confirm the readiness indicator recovers. Repeat with a revoked
   synthetic session and confirm the copy is erased on reconnect.

Record device model, Android/Chrome versions, test date, the selected synthetic
record reference, each step's pass/fail and any error text. No screenshots of
private records. Production acceptance requires review of these results, a
separate iOS run, and the official GIS/offline policy gates.

## Mobile access check (2026-12-05)

On the Android phone, confirm the app reports a browser-trusted HTTPS
connection before preparing offline records. An HTTP LAN URL must report
untrusted and refuse offline-copy preparation. Test portrait and landscape
with display cutouts and gesture navigation so controls remain clear of the
safe areas. Record the device and browser versions using synthetic data only.

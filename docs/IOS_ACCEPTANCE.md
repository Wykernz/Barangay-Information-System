# iPhone acceptance record

Status: **pending physical-device run**. Target: Safari on a current iPhone,
using a trusted HTTPS LAN origin and synthetic staff records. The user confirmed
2026-12-04 that both iPhone and Android are required targets. Record the device
model, iOS version, Safari version, date, and each result without credentials,
private records, or screenshots of personal data.

1. Open the HTTPS origin in Safari. Confirm certificate trust, sign-in, and
   the app's trusted HTTPS status; an HTTP LAN URL must report untrusted and
   must not prepare offline records.
   navigation. Use Share > Add to Home Screen, launch the icon, and confirm the
   app opens as a standalone staff workspace with the expected title and icon.
2. Test portrait and landscape: dashboard, resident, household, family, and
   property-map screens. Confirm no horizontal page overflow, clipped controls,
   obscured text, or inaccessible action at the notch/home indicator.
3. On a synthetic housing unit, tap and drag the house point, preview typed
   WGS84 coordinates, and verify that a changed input requires a new preview.
   Confirm no automatic write occurs.
4. Test location permission allowed and denied. The estimated position must be
   an unsaved draft with displayed accuracy; denial must leave manual entry
   available. Save one authorized synthetic revision, reload, and check history.
5. With a screen lock enabled, explicitly prepare a synthetic resident and
   household list using an app PIN. Disconnect and reopen the installed app.
   Confirm the list stays hidden until PIN unlock, is read-only, and locks when
   backgrounded. Reconnect and confirm the server readiness indicator recovers.
   Repeat with a revoked synthetic session and confirm the copy is erased.
6. Sign out and return to the installed app. Confirm protected screens require
   a server-authorized sign-in. Record any stale screen or private data shown.

Do not mark iPhone acceptance complete from desktop emulation. Repeat after
offline write synchronization is enabled, including the approved seven-day
expiry and next-connection revocation behavior. Official
boundary and production LAN deployment acceptance remain separate gates.

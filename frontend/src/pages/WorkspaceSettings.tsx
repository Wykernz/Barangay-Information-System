import { Link } from "react-router-dom";
import { ClipboardList, LockKeyhole, MapPinned } from "lucide-react";

export default function WorkspaceSettings() {
  return (
    <>
      <p className="eyebrow">WORKSPACE</p>
      <h1>Settings &amp; device access</h1>
      <section className="panel">
        <h2>Saved records</h2>
        <p>
          Resident, household, family and housing records are saved to the
          barangay server. Use Refresh records in a registry to load changes
          made by another staff member. Signing out does not delete server
          records.
        </p>
        <Link to="/residents">Open resident registry</Link>
      </section>
      <section className="panel">
        <h2>
          <ClipboardList size={20} aria-hidden="true" /> Offline preparation
        </h2>
        <p>
          Prepare an encrypted copy while signed in and connected. A device
          screen lock and an app PIN are required. The copy expires within seven
          days. Open Installation and offline availability to check this
          device's app status.
        </p>
        <Link to="/field">Prepare or review this device's offline copy</Link>
      </section>
      <section className="panel">
        <h2>
          <MapPinned size={20} aria-hidden="true" /> Field collection &amp;
          upload
        </h2>
        <p>
          Offline location captures stay on this device until you reconnect,
          review and explicitly upload them. Locking the workspace keeps the
          encrypted queue. Review pending captures before removing an offline
          copy or signing out.
        </p>
        <p>
          <Link to="/field/map">Open field map</Link>
        </p>
        <Link to="/field/sync">Review location synchronization</Link>
      </section>
      <section className="panel">
        <h2>
          <LockKeyhole size={20} aria-hidden="true" /> Account security
        </h2>
        <p>
          Contact your system administrator for password changes and access
          assignments. Health and complaint information require separate
          permission. Report a lost device to your administrator promptly.
        </p>
      </section>
    </>
  );
}

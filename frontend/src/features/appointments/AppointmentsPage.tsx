import { useEffect, useState, type FormEvent } from "react";
import { CalendarClock, Plus } from "lucide-react";
import "./appointments.css";
import {
  APPOINTMENT_STATUS_LABELS,
  WEEKDAY_LABELS,
  appointmentError,
  createAppointmentService,
  createClosure,
  createOperatingHour,
  loadAppointmentHistory,
  loadAppointmentServices,
  loadAppointments,
  loadClosures,
  loadOperatingHours,
  rescheduleAppointment,
  scheduleAppointment,
  transitionAppointment,
  type Appointment,
  type AppointmentHistoryEntry,
  type AppointmentService,
  type ServiceClosure,
  type ServiceOperatingHour,
} from "./api";

function formatDateTime(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString("en-PH", {
    timeZone: "Asia/Manila",
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export default function AppointmentsPage() {
  const [services, setServices] = useState<AppointmentService[]>([]);
  const [hours, setHours] = useState<ServiceOperatingHour[]>([]);
  const [closures, setClosures] = useState<ServiceClosure[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [serviceFilter, setServiceFilter] = useState("");

  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [serviceId, setServiceId] = useState("");
  const [visitorName, setVisitorName] = useState("");
  const [purpose, setPurpose] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");

  const [newServiceName, setNewServiceName] = useState("");
  const [newServiceDuration, setNewServiceDuration] = useState("30");
  const [newServiceCapacity, setNewServiceCapacity] = useState("1");

  const [hourService, setHourService] = useState("");
  const [hourDay, setHourDay] = useState("0");
  const [hourOpen, setHourOpen] = useState("08:00");
  const [hourClose, setHourClose] = useState("17:00");

  const [closureDate, setClosureDate] = useState("");
  const [closureReason, setClosureReason] = useState("");
  const [closureService, setClosureService] = useState("");

  const [selectedHistory, setSelectedHistory] = useState<{
    appointment: Appointment;
    entries: AppointmentHistoryEntry[];
  } | null>(null);
  const [rescheduling, setRescheduling] = useState<Appointment | null>(null);
  const [rescheduleStart, setRescheduleStart] = useState("");
  const [rescheduleEnd, setRescheduleEnd] = useState("");
  const [rescheduleReason, setRescheduleReason] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    Promise.all([
      loadAppointmentServices(controller.signal),
      loadAppointments(
        {
          ...(search.trim() ? { search: search.trim() } : {}),
          ...(statusFilter ? { status: statusFilter } : {}),
          ...(serviceFilter ? { service: serviceFilter } : {}),
        },
        controller.signal,
      ),
      loadOperatingHours(controller.signal).catch(() => []),
      loadClosures(controller.signal).catch(() => []),
    ])
      .then(([svc, rows, hrs, cls]) => {
        if (controller.signal.aborted) return;
        setServices(svc);
        setAppointments(rows);
        setHours(hrs);
        setClosures(cls);
        if (!serviceId && svc[0]) setServiceId(svc[0].id);
        if (!hourService && svc[0]) setHourService(svc[0].id);
        setLoading(false);
      })
      .catch((failure) => {
        if (controller.signal.aborted) return;
        setError(appointmentError(failure));
        setLoading(false);
      });
    return () => controller.abort();
  }, [refresh, statusFilter, serviceFilter]);

  async function handleSchedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const created = await scheduleAppointment({
        service: serviceId,
        visitor_name: visitorName.trim(),
        purpose: purpose.trim(),
        scheduled_start: new Date(start).toISOString(),
        scheduled_end: new Date(end).toISOString(),
      });
      setNotice(`Scheduled appointment ${created.reference}.`);
      setVisitorName("");
      setPurpose("");
      setStart("");
      setEnd("");
      setScheduleOpen(false);
      setRefresh((v) => v + 1);
    } catch (failure) {
      setError(appointmentError(failure));
    } finally {
      setBusy(false);
    }
  }

  async function handleTransition(
    appointment: Appointment,
    action: "approve" | "reject" | "cancel" | "complete" | "no-show",
  ) {
    if (busy) return;
    let reason = "";
    if (action === "reject" || action === "cancel") {
      const entered = window.prompt(
        `Enter a reason to ${action} appointment ${appointment.reference}:`,
      );
      if (entered === null) return;
      reason = entered.trim();
      if (!reason) {
        setError(`A reason is required to ${action} this appointment.`);
        return;
      }
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const updated = await transitionAppointment(
        appointment.id,
        action,
        reason,
      );
      setNotice(
        `Appointment ${updated.reference} is now ${APPOINTMENT_STATUS_LABELS[updated.status]}.`,
      );
      setRefresh((v) => v + 1);
    } catch (failure) {
      setError(appointmentError(failure));
    } finally {
      setBusy(false);
    }
  }

  async function handleReschedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!rescheduling || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const updated = await rescheduleAppointment(rescheduling.id, {
        scheduled_start: new Date(rescheduleStart).toISOString(),
        scheduled_end: new Date(rescheduleEnd).toISOString(),
        reason: rescheduleReason.trim(),
      });
      setNotice(`Rescheduled appointment ${updated.reference}.`);
      setRescheduling(null);
      setRescheduleReason("");
      setRefresh((v) => v + 1);
    } catch (failure) {
      setError(appointmentError(failure));
    } finally {
      setBusy(false);
    }
  }

  async function openHistory(appointment: Appointment) {
    setError("");
    try {
      const entries = await loadAppointmentHistory(appointment.id);
      setSelectedHistory({ appointment, entries });
    } catch (failure) {
      setError(appointmentError(failure));
    }
  }

  async function handleCreateService(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const created = await createAppointmentService({
        name: newServiceName.trim(),
        description: "",
        duration_minutes: Number(newServiceDuration),
        capacity_per_slot: Number(newServiceCapacity),
      });
      setNotice(`Configured service "${created.name}".`);
      setNewServiceName("");
      setRefresh((v) => v + 1);
    } catch (failure) {
      setError(appointmentError(failure));
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateHour(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !hourService) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await createOperatingHour({
        service: hourService,
        day_of_week: Number(hourDay),
        opens_at: hourOpen,
        closes_at: hourClose,
      });
      setNotice("Saved operating hour window.");
      setRefresh((v) => v + 1);
    } catch (failure) {
      setError(appointmentError(failure));
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateClosure(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !closureDate) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await createClosure({
        service: closureService || null,
        closed_on: closureDate,
        reason: closureReason.trim(),
      });
      setNotice(`Recorded closure for ${closureDate}.`);
      setClosureDate("");
      setClosureReason("");
      setRefresh((v) => v + 1);
    } catch (failure) {
      setError(appointmentError(failure));
    } finally {
      setBusy(false);
    }
  }

  const activeServices = services.filter((s) => s.is_active);
  const scheduledCount = appointments.filter(
    (a) => a.status === "SCHEDULED",
  ).length;
  const approvedCount = appointments.filter(
    (a) => a.status === "APPROVED",
  ).length;
  const completedCount = appointments.filter(
    (a) => a.status === "COMPLETED",
  ).length;

  return (
    <section className="appointments-page">
      <header className="appointments-header">
        <div>
          <p className="eyebrow">PROGRAMS & SERVICES / APPOINTMENTS</p>
          <h1>Staff appointments</h1>
          <p>
            Staff-only appointment scheduling with transactional slot capacity,
            configured operating hours, closures, and full status history.
          </p>
        </div>
        <button
          type="button"
          disabled={activeServices.length === 0}
          onClick={() => setScheduleOpen((open) => !open)}
        >
          <Plus size={17} /> Schedule appointment
        </button>
      </header>

      {error && (
        <p role="alert" className="appointments-alert">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="appointments-notice">
          {notice}
        </p>
      )}

      <section className="appointments-stats" aria-label="Appointment summary">
        <div className="appointments-stat-card">
          <span>
            <CalendarClock size={15} /> Loaded appointments
          </span>
          <strong>{loading ? "—" : appointments.length}</strong>
        </div>
        <div className="appointments-stat-card">
          <span>
            <CalendarClock size={15} /> Scheduled
          </span>
          <strong>{loading ? "—" : scheduledCount}</strong>
        </div>
        <div className="appointments-stat-card">
          <span>
            <CalendarClock size={15} /> Approved
          </span>
          <strong>{loading ? "—" : approvedCount}</strong>
        </div>
        <div className="appointments-stat-card">
          <span>
            <CalendarClock size={15} /> Completed
          </span>
          <strong>{loading ? "—" : completedCount}</strong>
        </div>
      </section>

      {scheduleOpen && (
        <form className="appointments-card" onSubmit={handleSchedule}>
          <div>
            <h2>Schedule an appointment</h2>
            <p className="muted">
              Slots are checked against configured closures, operating hours,
              and service capacity on save.
            </p>
          </div>
          <div className="appointments-form-grid">
            <label>
              Service
              <select
                required
                value={serviceId}
                onChange={(e) => setServiceId(e.target.value)}
              >
                {activeServices.map((service) => (
                  <option key={service.id} value={service.id}>
                    {service.name} ({service.duration_minutes}m · cap{" "}
                    {service.capacity_per_slot})
                  </option>
                ))}
              </select>
            </label>
            <label>
              Visitor / subject name
              <input
                required
                maxLength={150}
                value={visitorName}
                onChange={(e) => setVisitorName(e.target.value)}
                placeholder="Full name"
              />
            </label>
            <label>
              Purpose
              <input
                maxLength={500}
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                placeholder="Optional purpose note"
              />
            </label>
            <label>
              Start date and time
              <input
                required
                type="datetime-local"
                value={start}
                onChange={(e) => setStart(e.target.value)}
              />
            </label>
            <label>
              End date and time
              <input
                required
                type="datetime-local"
                value={end}
                onChange={(e) => setEnd(e.target.value)}
              />
            </label>
          </div>
          <div className="housing-form-actions">
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => setScheduleOpen(false)}
            >
              Cancel
            </button>
            <button type="submit" disabled={busy}>
              {busy ? "Scheduling…" : "Confirm schedule"}
            </button>
          </div>
        </form>
      )}

      {rescheduling && (
        <form className="appointments-card" onSubmit={handleReschedule}>
          <div>
            <h2>Reschedule {rescheduling.reference}</h2>
            <p className="muted">
              Previous dates and times are preserved in history.
            </p>
          </div>
          <div className="appointments-form-grid">
            <label>
              New start
              <input
                required
                type="datetime-local"
                value={rescheduleStart}
                onChange={(e) => setRescheduleStart(e.target.value)}
              />
            </label>
            <label>
              New end
              <input
                required
                type="datetime-local"
                value={rescheduleEnd}
                onChange={(e) => setRescheduleEnd(e.target.value)}
              />
            </label>
            <label>
              Reason
              <input
                maxLength={500}
                value={rescheduleReason}
                onChange={(e) => setRescheduleReason(e.target.value)}
                placeholder="Optional reschedule reason"
              />
            </label>
          </div>
          <div className="housing-form-actions">
            <button
              type="button"
              className="secondary"
              onClick={() => setRescheduling(null)}
            >
              Cancel
            </button>
            <button type="submit" disabled={busy}>
              Save reschedule
            </button>
          </div>
        </form>
      )}

      <section className="appointments-card">
        <form
          className="appointments-filter-bar"
          onSubmit={(e) => {
            e.preventDefault();
            setRefresh((v) => v + 1);
          }}
        >
          <label>
            <span>Search appointments</span>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Reference, visitor, purpose, or service"
            />
          </label>
          <label>
            Status
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">All statuses</option>
              {Object.entries(APPOINTMENT_STATUS_LABELS).map(
                ([code, label]) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ),
              )}
            </select>
          </label>
          <label>
            Service filter
            <select
              value={serviceFilter}
              onChange={(e) => setServiceFilter(e.target.value)}
            >
              <option value="">All services</option>
              {services.map((service) => (
                <option key={service.id} value={service.id}>
                  {service.name}
                </option>
              ))}
            </select>
          </label>
          <button type="submit">Apply filters</button>
        </form>

        {loading && <p role="status">Loading appointments…</p>}
        {!loading && appointments.length === 0 && (
          <div className="appointments-empty">
            <CalendarClock size={27} />
            <strong>No appointments recorded</strong>
            <span>
              {activeServices.length === 0
                ? "Configure an appointment service below before scheduling."
                : "Schedule a staff-managed appointment to get started."}
            </span>
          </div>
        )}
        {!loading && appointments.length > 0 && (
          <div className="appointments-table-wrap">
            <table className="appointments-table">
              <thead>
                <tr>
                  <th>Reference</th>
                  <th>Service</th>
                  <th>Visitor / Resident</th>
                  <th>Schedule (Asia/Manila)</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {appointments.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <strong>{item.reference}</strong>
                    </td>
                    <td>{item.service_name}</td>
                    <td>
                      {item.visitor_name ||
                        item.resident_reference ||
                        "Recorded resident"}
                    </td>
                    <td>
                      {formatDateTime(item.scheduled_start)} –{" "}
                      {formatDateTime(item.scheduled_end)}
                    </td>
                    <td>
                      <span
                        className={`apt-badge apt-badge--${item.status.toLowerCase()}`}
                      >
                        {APPOINTMENT_STATUS_LABELS[item.status]}
                      </span>
                    </td>
                    <td>
                      <div className="appointments-actions">
                        {item.status === "SCHEDULED" && (
                          <>
                            <button
                              type="button"
                              className="secondary"
                              disabled={busy}
                              onClick={() => handleTransition(item, "approve")}
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              className="secondary"
                              disabled={busy}
                              onClick={() => handleTransition(item, "reject")}
                            >
                              Reject
                            </button>
                          </>
                        )}
                        {(item.status === "SCHEDULED" ||
                          item.status === "APPROVED") && (
                          <>
                            <button
                              type="button"
                              className="secondary"
                              disabled={busy}
                              onClick={() => handleTransition(item, "complete")}
                            >
                              Complete
                            </button>
                            <button
                              type="button"
                              className="secondary"
                              disabled={busy}
                              onClick={() => handleTransition(item, "no-show")}
                            >
                              No-show
                            </button>
                            <button
                              type="button"
                              className="secondary"
                              disabled={busy}
                              onClick={() => handleTransition(item, "cancel")}
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              className="secondary"
                              disabled={busy}
                              onClick={() => setRescheduling(item)}
                            >
                              Reschedule
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          className="secondary"
                          onClick={() => openHistory(item)}
                        >
                          History
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selectedHistory && (
        <section
          className="appointments-card"
          aria-label="Appointment status history"
        >
          <h2>History for {selectedHistory.appointment.reference}</h2>
          <ul className="appointments-history-list">
            {selectedHistory.entries.map((entry) => (
              <li key={entry.id}>
                <strong>{formatDateTime(entry.created_at)}</strong> —{" "}
                {entry.previous_status
                  ? `${entry.previous_status} → ${entry.new_status}`
                  : entry.new_status}
                {entry.actor_username ? ` by ${entry.actor_username}` : ""}
                {entry.reason ? `: ${entry.reason}` : ""}
              </li>
            ))}
          </ul>
          <div>
            <button
              type="button"
              className="secondary"
              onClick={() => setSelectedHistory(null)}
            >
              Close history
            </button>
          </div>
        </section>
      )}

      <details className="appointments-config-details">
        <summary>Configure services, operating hours & closures</summary>
        <div className="appointments-config-grid">
          <form
            className="appointments-config-section"
            onSubmit={handleCreateService}
          >
            <h3>Add appointment service</h3>
            <div className="appointments-form-grid">
              <label>
                Service name
                <input
                  required
                  maxLength={150}
                  value={newServiceName}
                  onChange={(e) => setNewServiceName(e.target.value)}
                />
              </label>
              <label>
                Duration (minutes)
                <input
                  required
                  type="number"
                  min={5}
                  max={480}
                  value={newServiceDuration}
                  onChange={(e) => setNewServiceDuration(e.target.value)}
                />
              </label>
              <label>
                Capacity per slot
                <input
                  required
                  type="number"
                  min={1}
                  value={newServiceCapacity}
                  onChange={(e) => setNewServiceCapacity(e.target.value)}
                />
              </label>
            </div>
            <button type="submit" disabled={busy}>
              Save service
            </button>
          </form>

          {services.length > 0 && (
            <form
              className="appointments-config-section"
              onSubmit={handleCreateHour}
            >
              <h3>Add operating hour window</h3>
              <div className="appointments-form-grid">
                <label>
                  Hour service
                  <select
                    value={hourService}
                    onChange={(e) => setHourService(e.target.value)}
                  >
                    {services.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Weekday
                  <select
                    value={hourDay}
                    onChange={(e) => setHourDay(e.target.value)}
                  >
                    {WEEKDAY_LABELS.map((label, index) => (
                      <option key={label} value={index}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Opens at
                  <input
                    required
                    type="time"
                    value={hourOpen}
                    onChange={(e) => setHourOpen(e.target.value)}
                  />
                </label>
                <label>
                  Closes at
                  <input
                    required
                    type="time"
                    value={hourClose}
                    onChange={(e) => setHourClose(e.target.value)}
                  />
                </label>
              </div>
              <button type="submit" disabled={busy}>
                Save operating hour
              </button>
              {hours.length > 0 && (
                <ul className="appointments-pill-list">
                  {hours.map((h) => (
                    <li key={h.id}>
                      {WEEKDAY_LABELS[h.day_of_week]}: {h.opens_at} –{" "}
                      {h.closes_at}
                    </li>
                  ))}
                </ul>
              )}
            </form>
          )}

          <form
            className="appointments-config-section"
            onSubmit={handleCreateClosure}
          >
            <h3>Add closure date</h3>
            <div className="appointments-form-grid">
              <label>
                Closure scope
                <select
                  value={closureService}
                  onChange={(e) => setClosureService(e.target.value)}
                >
                  <option value="">All services (office-wide)</option>
                  {services.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Closed date
                <input
                  required
                  type="date"
                  value={closureDate}
                  onChange={(e) => setClosureDate(e.target.value)}
                />
              </label>
              <label>
                Closure reason
                <input
                  maxLength={300}
                  value={closureReason}
                  onChange={(e) => setClosureReason(e.target.value)}
                />
              </label>
            </div>
            <button type="submit" disabled={busy}>
              Save closure
            </button>
            {closures.length > 0 && (
              <ul className="appointments-pill-list">
                {closures.map((c) => (
                  <li key={c.id}>
                    {c.closed_on} ({c.service ? "service" : "office-wide"}){" "}
                    {c.reason ? `— ${c.reason}` : ""}
                  </li>
                ))}
              </ul>
            )}
          </form>
        </div>
      </details>
    </section>
  );
}

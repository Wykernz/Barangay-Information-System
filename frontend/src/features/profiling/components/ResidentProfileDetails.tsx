import { useEffect, useId, useState, type ReactNode } from "react";
import {
  ClipboardList,
  HeartPulse,
  History,
  House,
  MapPin,
  UserRound,
  UsersRound,
} from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "../../../api";
import type { RecordRow } from "../../../demo/catalog";
import { ageAt } from "../../../demo/catalog";
import { householdMapUrl } from "../../gis/api";
import "../residentDetails.css";
import { formatResidentDate, formatResidentTimestamp } from "../residentDates";

type Membership = {
  family?: string | null;
  id: string;
  household: string;
  relationship: string;
  is_head: boolean;
  valid_from: string;
  valid_to: string | null;
};
type MembershipPage = { results: Membership[]; next: string | null };
type AuditEvent = {
  id: string;
  occurred_at: string;
  actor_username: string | null;
  action: string;
  target_type: string;
  target_id: string;
};
type AuditPage = { results: AuditEvent[] };

const groups = [
  {
    title: "Personal Information",
    icon: UserRound,
    items: [
      ["Person ID", "personId"],
      ["First name", "firstName"],
      ["Middle name", "middleName"],
      ["Last name", "surname"],
      ["Suffix", "suffix"],
      ["Date of birth", "birthdate"],
      ["Age", "age"],
      ["Sex", "sex"],
      ["Civil status", "civilStatus"],
    ],
  },
  {
    title: "Other Information",
    icon: MapPin,
    items: [
      ["Nationality", "nationality"],
      ["Place of birth", "placeOfBirth"],
      ["Contact number", "contactNumber"],
      ["Email address", "email"],
    ],
  },
  {
    title: "Residency Information",
    icon: UsersRound,
    items: [
      ["Residency classification", "residencyClassification"],
      ["Residency status", "residencyStatus"],
      ["Date of registration", "registrationDate"],
      ["Purok", "purok"],
    ],
  },
  {
    title: "Record Status",
    icon: ClipboardList,
    items: [
      ["Record status", "recordStatus"],
      ["Verification", "status"],
    ],
  },
] as const;

async function loadResidentMemberships(
  residentId: string,
  signal: AbortSignal,
) {
  const rows: Membership[] = [];
  for (let page = 1; ; page++) {
    const { data } = await api.get<MembershipPage>("household-memberships/", {
      params: { resident: residentId, page },
      signal,
    });
    rows.push(...data.results);
    if (!data.next) return rows;
  }
}

export function ResidentProfileDetails({
  resident,
  relationship,
  actions,
  selectedSection,
  onSectionChange,
}: {
  resident: RecordRow;
  relationship: string;
  actions?: ReactNode;
  selectedSection?: string;
  onSectionChange?: (section: string) => void;
}) {
  const panelId = useId();
  const databaseRecord = resident._storage === "database";
  const [localSection, setLocalSection] = useState("personal");
  const section = selectedSection ?? localSection;

  function setSection(nextSection: string) {
    if (onSectionChange) {
      onSectionChange(nextSection);
    } else {
      setLocalSection(nextSection);
    }
  }
  const [memberships, setMemberships] = useState<Membership[] | null>(null);
  const [membershipError, setMembershipError] = useState(false);
  const [history, setHistory] = useState<AuditEvent[] | null>(null);
  const [historyError, setHistoryError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [failedPhoto, setFailedPhoto] = useState("");
  useEffect(() => {
    if (!databaseRecord) return;
    let active = true;
    const controller = new AbortController();
    setMemberships(null);
    setMembershipError(false);
    setHistory(null);
    setHistoryError(false);
    loadResidentMemberships(resident.id, controller.signal)
      .then((rows) => {
        if (active) setMemberships(rows);
      })
      .catch(() => {
        if (active) setMembershipError(true);
      });
    api
      .get<AuditPage>("audit/events/", {
        params: { search: resident.id, page: 1 },
        signal: controller.signal,
      })
      .then(({ data }) => {
        if (active)
          setHistory(
            data.results.filter((event) => event.target_id === resident.id),
          );
      })
      .catch(() => {
        if (active) setHistoryError(true);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [databaseRecord, resident.id, retry]);
  const identity = (
    <header className="resident-profile-header" aria-label="Resident identity">
      <div className="resident-profile-photo">
        {resident.photoUrl && failedPhoto !== resident.photoUrl ? (
          <img
            src={resident.photoUrl}
            alt={`Profile photograph of ${resident.name}`}
            onError={() => setFailedPhoto(resident.photoUrl)}
          />
        ) : (
          <span>
            No photo
            <br />
            available
          </span>
        )}
      </div>
      <div className="resident-profile-identity">
        <h2>{resident.name}</h2>
        <p>
          Reference number <strong>{resident.personId || resident.id}</strong>
        </p>
        <div className="resident-profile-meta">
          <span
            className={
              resident.archived === "true"
                ? "resident-profile-status is-archived"
                : "resident-profile-status"
            }
          >
            {resident.archived === "true" ? "Archived record" : "Active record"}
          </span>
          <span>{relationship}</span>
          <span>
            {databaseRecord ? "Database record" : "Local sample · session only"}
          </span>
        </div>
      </div>
      {actions && (
        <div className="resident-profile-actions" aria-label="Record actions">
          {actions}
        </div>
      )}
      {resident.archived === "true" && (
        <p className="resident-profile-archive-note">
          This record is archived. Historical relationships are retained;
          restoring does not reopen ended memberships.
        </p>
      )}
    </header>
  );
  function value(key: string) {
    if (key === "age")
      return resident.birthdate
        ? `${ageAt(resident.birthdate)} (calculated)`
        : "Not recorded";
    if (key === "personId") return resident.personId || resident.id;
    if (key === "registrationDate")
      return formatResidentTimestamp(resident.registrationDate);
    if (key === "birthdate") return formatResidentDate(resident.birthdate);
    return resident[key] || "Not recorded";
  }
  if (databaseRecord) {
    const sections = [
      ["personal", "Personal Information", "Personal"],
      ["residency", "Residency Information", "Residency"],
      ["household", "Household Membership", "Household"],
      ["family", "Family Relationships", "Family"],
      ["health", "Health Information", "Health"],
      ["history", "Record History", "History"],
    ] as const;
    const shownGroups =
      section === "personal"
        ? groups.slice(0, 2)
        : section === "residency"
          ? groups.slice(2)
          : [];
    const today = new Date().toLocaleDateString("en-CA", {
      timeZone: "Asia/Manila",
    });
    return (
      <div className="resident-profile-details">
        {identity}
        <div className="resident-detail-tab-content">
          <nav
            className="resident-detail-tabs"
            aria-label="Resident profile sections"
          >
            {sections.map(([key, label, shortLabel]) => (
              <button
                type="button"
                key={key}
                aria-pressed={section === key}
                aria-label={label}
                aria-controls={panelId}
                className={section === key ? "is-selected" : ""}
                onClick={() => setSection(key)}
              >
                {shortLabel}
              </button>
            ))}
          </nav>
          <div
            id={panelId}
            role="region"
            aria-label={sections.find(([key]) => key === section)?.[1]}
            tabIndex={0}
          >
            {shownGroups.map(({ title, items }) => (
              <section className="resident-view-card" key={title}>
                <h2>{title}</h2>
                <dl>
                  {items.map(([label, key]) => (
                    <div key={key}>
                      <dt>{label}</dt>
                      <dd>{value(key)}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
            {section === "household" && (
              <section className="resident-view-card">
                <h2>
                  <House size={20} /> Household membership
                </h2>
                {membershipError ? (
                  <p role="alert">
                    Membership records are unavailable for this account.
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => setRetry((n) => n + 1)}
                    >
                      Retry records
                    </button>
                  </p>
                ) : memberships === null ? (
                  <p role="status">Loading household memberships…</p>
                ) : memberships.length ? (
                  <div className="resident-membership-list">
                    {memberships.map((item) => {
                      const current =
                        item.valid_from <= today &&
                        (!item.valid_to || item.valid_to >= today);
                      return (
                        <article key={item.id}>
                          <strong>
                            {item.is_head
                              ? "Head of household"
                              : item.relationship || "Member"}
                          </strong>
                          <span>
                            {current ? "Current" : "Historical"} ·{" "}
                            {formatResidentDate(item.valid_from)}
                            {item.valid_to
                              ? ` to ${formatResidentDate(item.valid_to)}`
                              : ""}
                          </span>
                          <Link to={`/households/${item.household}`}>
                            Open household
                          </Link>
                          {current && (
                            <Link to={householdMapUrl(item.household)}>
                              View current household on map
                            </Link>
                          )}
                        </article>
                      );
                    })}
                  </div>
                ) : (
                  <p>No household memberships are recorded.</p>
                )}
              </section>
            )}
            {section === "family" && (
              <section className="resident-view-card">
                <h2>
                  <UsersRound size={20} /> Family relationships
                </h2>
                <p>
                  Family groups are maintained in the family registry.
                  Membership is explicitly assigned; surname and marital status
                  do not determine it.
                </p>
                <Link to="/families">Open family registry</Link>
                {membershipError ? (
                  <p role="alert">
                    Family membership records are unavailable for this account.{" "}
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => setRetry((n) => n + 1)}
                    >
                      Retry records
                    </button>
                  </p>
                ) : memberships === null ? (
                  <p role="status">Loading family relationships…</p>
                ) : !memberships.some((item) => item.family) ? (
                  <p>No family assignments are recorded.</p>
                ) : null}
                {memberships
                  ?.filter((item) => item.family)
                  .map((item) => (
                    <p key={item.id}>
                      Family {item.family} ·{" "}
                      {formatResidentDate(item.valid_from)} to{" "}
                      {item.valid_to
                        ? formatResidentDate(item.valid_to)
                        : "present"}{" "}
                      <Link to={`/households/${item.household}`}>
                        Open household
                      </Link>
                    </p>
                  ))}
              </section>
            )}
            {section === "health" && (
              <section className="resident-view-card">
                <h2>
                  <HeartPulse size={20} /> Health information
                </h2>
                <p>
                  Health details require separate health-workspace
                  authorization.
                </p>
                <Link to="/health">Open Health workspace</Link>
              </section>
            )}
            {section === "history" && (
              <section className="resident-view-card">
                <h2>
                  <History size={20} /> Record history
                </h2>
                {historyError ? (
                  <p role="status">
                    Audit history is unavailable for this account.
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => setRetry((n) => n + 1)}
                    >
                      Retry records
                    </button>
                  </p>
                ) : history === null ? (
                  <p role="status">Loading record history…</p>
                ) : history.length ? (
                  <div className="resident-membership-list">
                    {history.map((event) => (
                      <article key={event.id}>
                        <strong>{event.action}</strong>
                        <span>
                          {event.actor_username ?? "System"} ·{" "}
                          {formatResidentTimestamp(event.occurred_at)}
                        </span>
                      </article>
                    ))}
                  </div>
                ) : (
                  <p>No visible audit events are recorded for this profile.</p>
                )}
              </section>
            )}
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="resident-profile-details">
      {identity}
      <div className="resident-view-sections">
        {groups.map(({ title, icon: Icon, items }) => (
          <section
            className="resident-view-card"
            key={title}
            aria-label={title}
          >
            <h2>
              <Icon size={20} aria-hidden="true" />
              {title}
            </h2>
            <dl>
              {items.map(([label, key]) => (
                <div key={key}>
                  <dt>{label}</dt>
                  <dd>{value(key)}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </div>
  );
}

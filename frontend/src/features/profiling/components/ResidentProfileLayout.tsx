import {
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
} from "react";
import type { RecordRow } from "../../../demo/catalog";
import { ageAt } from "../../../demo/catalog";
import { formatResidentTimestamp } from "../residentDates";
import "../personProfile.css";
import "../residentForm.css";

const personal = [
  "firstName",
  "middleName",
  "surname",
  "suffix",
  "birthdate",
  "sex",
  "civilStatus",
  "nationality",
  "placeOfBirth",
];
const contact = ["contactNumber", "email"];
const residency = ["residencyClassification", "residencyStatus", "purok"];
const grouped = new Set([
  ...personal,
  ...contact,
  ...residency,
  "recordStatus",
]);
const sections = [
  ["personal", "Personal information"],
  ["contact", "Contact information"],
  ["residency", "Residency information"],
  ["household", "Household and family"],
  ["status", "Record status"],
] as const;

export function ResidentProfileLayout({
  draft,
  existing,
  fields,
  photoUrl,
  photoName,
  photoDisabled,
  onPhotoChange,
  ageSummary,
  notice,
  children,
}: {
  draft: RecordRow;
  existing: boolean;
  fields: Record<string, ReactNode>;
  photoUrl: string;
  photoName?: string;
  photoDisabled: boolean;
  onPhotoChange: (event: ChangeEvent<HTMLInputElement>) => void;
  ageSummary: ReactNode;
  notice?: string;
  children: ReactNode;
}) {
  const prefix = useId();
  const upload = useRef<HTMLInputElement>(null);
  const headings = useRef<Record<string, HTMLHeadingElement | null>>({});
  const [active, setActive] = useState("personal");
  const [failedPhoto, setFailedPhoto] = useState("");
  const extra = Object.keys(fields).filter((key) => !grouped.has(key));
  const registration = draft.registrationDate
    ? formatResidentTimestamp(draft.registrationDate)
    : existing
      ? "Not recorded"
      : "Assigned when saved";
  const heading = (key: string, label: string) => (
    <h3
      id={`${prefix}-${key}-heading`}
      tabIndex={-1}
      ref={(element) => {
        headings.current[key] = element;
      }}
    >
      {label}
    </h3>
  );
  return (
    <div className="resident-form-layout">
      <aside
        className="resident-form-rail"
        aria-label="Photograph and form navigation"
      >
        <div className="resident-form-photo-panel">
          <div className="resident-form-photo">
            {photoUrl && failedPhoto !== photoUrl ? (
              <img
                src={photoUrl}
                alt="Profile photo preview"
                onError={() => setFailedPhoto(photoUrl)}
              />
            ) : (
              <span>
                No photo
                <br />
                available
              </span>
            )}
          </div>
          <div className="resident-form-upload">
            <input
              ref={upload}
              className="person-photo-input"
              tabIndex={-1}
              type="file"
              aria-label="Profile photo"
              accept="image/jpeg,image/png"
              disabled={photoDisabled}
              onChange={onPhotoChange}
            />
            <button
              type="button"
              className="secondary"
              disabled={photoDisabled}
              onClick={() => upload.current?.click()}
            >
              Upload photo
            </button>
            <p>Optional JPEG or PNG, up to 5 MiB.</p>
            {photoName && (
              <p className="resident-form-photo-name">{photoName}</p>
            )}
          </div>
        </div>
        <nav
          className="resident-form-navigation"
          aria-label="Resident form sections"
        >
          <p>On this form</p>
          {sections.map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-controls={`${prefix}-${key}`}
              aria-current={active === key ? "location" : undefined}
              onClick={() => {
                setActive(key);
                headings.current[key]?.scrollIntoView({ block: "start" });
                headings.current[key]?.focus({ preventScroll: true });
              }}
            >
              {label}
            </button>
          ))}
        </nav>
      </aside>
      <div className="resident-form-sections">
        <section
          id={`${prefix}-personal`}
          aria-labelledby={`${prefix}-personal-heading`}
          onFocusCapture={() => setActive("personal")}
        >
          {heading("personal", "Personal information")}
          <div className="resident-form-grid">
            <label className="person-field">
              Person ID
              <input
                readOnly
                value={
                  draft.personId ||
                  (existing ? draft.id : "Assigned when saved")
                }
              />
            </label>
            {personal.slice(0, 5).map((key) => fields[key])}
            <label className="person-field">
              Age
              <input
                readOnly
                value={
                  draft.birthdate
                    ? String(ageAt(draft.birthdate))
                    : "Not recorded"
                }
              />
            </label>
            {personal.slice(5).map((key) => fields[key])}
          </div>
          {ageSummary && (
            <div className="resident-form-age" role="status">
              {ageSummary}
            </div>
          )}
        </section>
        <section
          id={`${prefix}-contact`}
          aria-labelledby={`${prefix}-contact-heading`}
          onFocusCapture={() => setActive("contact")}
        >
          {heading("contact", "Contact information")}
          <div className="resident-form-grid resident-form-grid--two">
            {contact.map((key) => fields[key])}
          </div>
        </section>
        <section
          id={`${prefix}-residency`}
          aria-labelledby={`${prefix}-residency-heading`}
          onFocusCapture={() => setActive("residency")}
        >
          {heading("residency", "Residency information")}
          <div className="resident-form-grid">
            {residency.map((key) => fields[key])}
            <label className="person-field">
              Date of registration
              <input readOnly value={registration} />
            </label>
          </div>
        </section>
        <section
          id={`${prefix}-household`}
          aria-labelledby={`${prefix}-household-heading`}
          onFocusCapture={() => setActive("household")}
        >
          {heading("household", "Household and family")}
          <p>
            Choose only known assignments. Family relationships are not
            inferred.
          </p>
          <div className="resident-form-grid">{children}</div>
        </section>
        <section
          id={`${prefix}-status`}
          aria-label="Record status section"
          onFocusCapture={() => setActive("status")}
        >
          {heading("status", "Record status")}
          <p>
            Record status is separate from residency classification and
            residency status.
          </p>
          <div className="resident-form-grid">
            {fields.recordStatus}
            {extra.map((key) => fields[key])}
          </div>
        </section>
        {notice && <p className="resident-form-note">{notice}</p>}
      </div>
    </div>
  );
}

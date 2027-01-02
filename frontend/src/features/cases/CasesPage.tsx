import { useEffect, useState, type FormEvent } from "react";
import { FileLock2, Paperclip, Plus, ShieldAlert } from "lucide-react";
import {
  CASE_STATUS_LABELS,
  addCaseActivityNote,
  caseAttachmentDownloadUrl,
  caseError,
  createCaseCategory,
  loadCaseActivities,
  loadCaseAttachments,
  loadCaseCategories,
  loadCases,
  registerCase,
  transitionCase,
  uploadCaseAttachment,
  type CaseActivity,
  type CaseAttachment,
  type CaseCategory,
  type ComplaintCase,
} from "./api";
import "./cases.css";

function formatDateTime(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString("en-PH", {
    timeZone: "Asia/Manila",
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export default function CasesPage() {
  const [categories, setCategories] = useState<CaseCategory[]>([]);
  const [cases, setCases] = useState<ComplaintCase[]>([]);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");

  const [registerOpen, setRegisterOpen] = useState(false);
  const [categoryId, setCategoryId] = useState("");
  const [title, setTitle] = useState("");
  const [incidentDate, setIncidentDate] = useState("");
  const [incidentLocation, setIncidentLocation] = useState("");
  const [complainantName, setComplainantName] = useState("");
  const [respondentName, setRespondentName] = useState("");
  const [summary, setSummary] = useState("");

  const [newCategoryName, setNewCategoryName] = useState("");
  const [newCategoryDesc, setNewCategoryDesc] = useState("");

  const [selectedCase, setSelectedCase] = useState<{
    record: ComplaintCase;
    activities: CaseActivity[];
    attachments: CaseAttachment[];
  } | null>(null);
  const [activityNote, setActivityNote] = useState("");
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  const [attachmentDesc, setAttachmentDesc] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setForbidden(false);
    Promise.all([
      loadCaseCategories(controller.signal),
      loadCases(
        {
          ...(search.trim() ? { search: search.trim() } : {}),
          ...(statusFilter ? { status: statusFilter } : {}),
          ...(categoryFilter ? { category: categoryFilter } : {}),
        },
        controller.signal,
      ),
    ])
      .then(([cats, rows]) => {
        if (controller.signal.aborted) return;
        setCategories(cats);
        setCases(rows);
        if (!categoryId && cats[0]) setCategoryId(cats[0].id);
        setLoading(false);
      })
      .catch((failure) => {
        if (controller.signal.aborted) return;
        const parsed = caseError(failure);
        setForbidden(parsed.forbidden);
        setError(parsed.message);
        setCases([]);
        setCategories([]);
        setLoading(false);
      });
    return () => controller.abort();
  }, [refresh, statusFilter, categoryFilter]);

  async function openCaseDetails(record: ComplaintCase) {
    setError("");
    try {
      const [activities, attachments] = await Promise.all([
        loadCaseActivities(record.id),
        loadCaseAttachments(record.id),
      ]);
      setSelectedCase({ record, activities, attachments });
    } catch (failure) {
      setError(caseError(failure).message);
    }
  }

  async function handleRegister(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const created = await registerCase({
        category: categoryId,
        title: title.trim(),
        incident_date: incidentDate || null,
        incident_location: incidentLocation.trim(),
        summary: summary.trim(),
        complainant_name: complainantName.trim(),
        respondent_name: respondentName.trim(),
      });
      setNotice(`Registered confidential case ${created.reference}.`);
      setTitle("");
      setIncidentDate("");
      setIncidentLocation("");
      setComplainantName("");
      setRespondentName("");
      setSummary("");
      setRegisterOpen(false);
      setRefresh((v) => v + 1);
    } catch (failure) {
      setError(caseError(failure).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleTransition(
    record: ComplaintCase,
    action: "review" | "resolve" | "withdraw" | "refer" | "close",
  ) {
    if (busy) return;
    let note = "";
    if (action !== "review") {
      const entered = window.prompt(
        `Enter disposition note to ${action} case ${record.reference}:`,
      );
      if (entered === null) return;
      note = entered.trim();
      if (!note) {
        setError(`A disposition note is required to ${action} this case.`);
        return;
      }
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const updated = await transitionCase(record.id, action, note);
      setNotice(
        `Case ${updated.reference} is now ${CASE_STATUS_LABELS[updated.status]}.`,
      );
      setRefresh((v) => v + 1);
      if (selectedCase?.record.id === updated.id) {
        await openCaseDetails(updated);
      }
    } catch (failure) {
      setError(caseError(failure).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleAddNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedCase || !activityNote.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      await addCaseActivityNote(selectedCase.record.id, activityNote.trim());
      setActivityNote("");
      await openCaseDetails(selectedCase.record);
    } catch (failure) {
      setError(caseError(failure).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleUploadAttachment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedCase || !attachmentFile || busy) return;
    setBusy(true);
    setError("");
    try {
      await uploadCaseAttachment(
        selectedCase.record.id,
        attachmentFile,
        attachmentDesc.trim(),
      );
      setAttachmentFile(null);
      setAttachmentDesc("");
      setNotice("Private evidence attachment uploaded and audited.");
      await openCaseDetails(selectedCase.record);
    } catch (failure) {
      setError(caseError(failure).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !newCategoryName.trim()) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const created = await createCaseCategory({
        name: newCategoryName.trim(),
        description: newCategoryDesc.trim(),
      });
      setNotice(`Added case category "${created.name}".`);
      setNewCategoryName("");
      setNewCategoryDesc("");
      setRefresh((v) => v + 1);
    } catch (failure) {
      setError(caseError(failure).message);
    } finally {
      setBusy(false);
    }
  }

  const activeCategories = categories.filter((c) => c.is_active);
  const openCount = cases.filter((c) => c.status !== "CLOSED").length;
  const resolvedCount = cases.filter((c) => c.status === "RESOLVED").length;
  const closedCount = cases.filter((c) => c.status === "CLOSED").length;

  return (
    <section className="cases-page">
      <header className="cases-header">
        <div>
          <p className="eyebrow">CONFIDENTIAL / COMPLAINTS & CASES</p>
          <h1>Complaints & cases</h1>
          <p>
            Restricted case registry requiring explicit Case Officers or Case
            Administrators access. Activities are append-only and evidence
            attachments are stored privately.
          </p>
        </div>
        {!forbidden && (
          <button
            type="button"
            disabled={activeCategories.length === 0}
            onClick={() => setRegisterOpen((open) => !open)}
          >
            <Plus size={17} /> Register case
          </button>
        )}
      </header>

      {forbidden && (
        <div role="alert" className="cases-restricted-banner">
          <ShieldAlert size={22} aria-hidden="true" />
          <div>
            <strong>Restricted confidential module</strong>
            <p>{error}</p>
          </div>
        </div>
      )}

      {!forbidden && error && (
        <p role="alert" className="cases-alert">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="cases-notice">
          {notice}
        </p>
      )}

      {!forbidden && (
        <>
          <section className="cases-stats" aria-label="Case summary">
            <div className="cases-stat-card">
              <span>
                <FileLock2 size={15} /> Loaded cases
              </span>
              <strong>{loading ? "—" : cases.length}</strong>
            </div>
            <div className="cases-stat-card">
              <span>
                <FileLock2 size={15} /> Open
              </span>
              <strong>{loading ? "—" : openCount}</strong>
            </div>
            <div className="cases-stat-card">
              <span>
                <FileLock2 size={15} /> Resolved
              </span>
              <strong>{loading ? "—" : resolvedCount}</strong>
            </div>
            <div className="cases-stat-card">
              <span>
                <FileLock2 size={15} /> Closed
              </span>
              <strong>{loading ? "—" : closedCount}</strong>
            </div>
          </section>

          {registerOpen && (
            <form className="cases-card" onSubmit={handleRegister}>
              <h2>Register complaint / case</h2>
              <div className="cases-form-grid">
                <label>
                  Category
                  <select
                    required
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                  >
                    {activeCategories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Case title
                  <input
                    required
                    maxLength={200}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </label>
                <label>
                  Complainant name
                  <input
                    required
                    maxLength={150}
                    value={complainantName}
                    onChange={(e) => setComplainantName(e.target.value)}
                  />
                </label>
                <label>
                  Respondent name (optional)
                  <input
                    maxLength={150}
                    value={respondentName}
                    onChange={(e) => setRespondentName(e.target.value)}
                  />
                </label>
                <label>
                  Incident date (optional)
                  <input
                    type="date"
                    value={incidentDate}
                    onChange={(e) => setIncidentDate(e.target.value)}
                  />
                </label>
                <label>
                  Incident location (optional)
                  <input
                    maxLength={300}
                    value={incidentLocation}
                    onChange={(e) => setIncidentLocation(e.target.value)}
                  />
                </label>
                <label style={{ gridColumn: "1 / -1" }}>
                  Incident summary
                  <textarea
                    required
                    rows={3}
                    value={summary}
                    onChange={(e) => setSummary(e.target.value)}
                  />
                </label>
              </div>
              <div className="cases-actions">
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setRegisterOpen(false)}
                >
                  Cancel
                </button>
                <button type="submit" disabled={busy}>
                  {busy ? "Registering…" : "Save confidential case"}
                </button>
              </div>
            </form>
          )}

          <section className="cases-card">
            <form
              className="cases-filter-bar"
              onSubmit={(e) => {
                e.preventDefault();
                setRefresh((v) => v + 1);
              }}
            >
              <label>
                Search cases
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Reference, title, or party name"
                />
              </label>
              <label>
                Status
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <option value="">All statuses</option>
                  {Object.entries(CASE_STATUS_LABELS).map(([code, label]) => (
                    <option key={code} value={code}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Category
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                >
                  <option value="">All categories</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <button type="submit">Apply filters</button>
            </form>

            {loading && <p role="status">Loading cases…</p>}
            {!loading && cases.length === 0 && (
              <div className="cases-empty">
                <FileLock2 size={27} />
                <strong>No cases recorded</strong>
                <span>
                  {activeCategories.length === 0
                    ? "Configure a case category below before registering a case."
                    : "Register a complaint or case to begin tracking activities."}
                </span>
              </div>
            )}
            {!loading && cases.length > 0 && (
              <div className="cases-table-wrap">
                <table className="cases-table">
                  <thead>
                    <tr>
                      <th>Reference</th>
                      <th>Category</th>
                      <th>Title</th>
                      <th>Complainant</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cases.map((item) => (
                      <tr key={item.id}>
                        <td>
                          <strong>{item.reference}</strong>
                        </td>
                        <td>{item.category_name}</td>
                        <td>{item.title}</td>
                        <td>{item.complainant_name || "Linked resident"}</td>
                        <td>
                          <span
                            className={`case-badge case-badge--${item.status.toLowerCase()}`}
                          >
                            {CASE_STATUS_LABELS[item.status]}
                          </span>
                        </td>
                        <td>
                          <div className="cases-actions">
                            <button
                              type="button"
                              className="secondary"
                              onClick={() => openCaseDetails(item)}
                            >
                              Open log & evidence
                            </button>
                            {item.status !== "CLOSED" &&
                              item.status !== "RESOLVED" &&
                              item.status !== "WITHDRAWN" &&
                              item.status !== "REFERRED" && (
                                <>
                                  <button
                                    type="button"
                                    className="secondary"
                                    disabled={busy}
                                    onClick={() =>
                                      handleTransition(item, "resolve")
                                    }
                                  >
                                    Resolve
                                  </button>
                                  <button
                                    type="button"
                                    className="secondary"
                                    disabled={busy}
                                    onClick={() =>
                                      handleTransition(item, "refer")
                                    }
                                  >
                                    Refer
                                  </button>
                                  <button
                                    type="button"
                                    className="secondary"
                                    disabled={busy}
                                    onClick={() =>
                                      handleTransition(item, "withdraw")
                                    }
                                  >
                                    Withdraw
                                  </button>
                                </>
                              )}
                            {item.status !== "CLOSED" && (
                              <button
                                type="button"
                                className="secondary"
                                disabled={busy}
                                onClick={() => handleTransition(item, "close")}
                              >
                                Close
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {selectedCase && (
            <section
              className="cases-card"
              aria-label="Case activity log and private evidence"
            >
              <h2>
                {selectedCase.record.reference} — {selectedCase.record.title}
              </h2>
              <p className="muted">{selectedCase.record.summary}</p>

              <h3>Append-only activity log</h3>
              <ul className="cases-timeline">
                {selectedCase.activities.map((entry) => (
                  <li key={entry.id}>
                    <strong>{formatDateTime(entry.created_at)}</strong> —{" "}
                    {entry.activity_type}
                    {entry.actor_username ? ` by ${entry.actor_username}` : ""}
                    {entry.note ? `: ${entry.note}` : ""}
                  </li>
                ))}
              </ul>

              {selectedCase.record.status !== "CLOSED" && (
                <form className="cases-form-grid" onSubmit={handleAddNote}>
                  <label style={{ gridColumn: "1 / -1" }}>
                    Add activity note
                    <input
                      required
                      maxLength={2000}
                      value={activityNote}
                      onChange={(e) => setActivityNote(e.target.value)}
                      placeholder="Record an append-only case update"
                    />
                  </label>
                  <div>
                    <button type="submit" disabled={busy}>
                      Append note
                    </button>
                  </div>
                </form>
              )}

              <h3>
                <Paperclip size={16} /> Private evidence attachments
              </h3>
              {selectedCase.attachments.length === 0 ? (
                <p className="muted">No evidence attachments uploaded.</p>
              ) : (
                <ul className="cases-timeline">
                  {selectedCase.attachments.map((att) => (
                    <li key={att.id}>
                      <strong>{att.original_filename}</strong> ({att.size_bytes}{" "}
                      bytes)
                      {att.description ? ` — ${att.description}` : ""}{" "}
                      <a
                        href={caseAttachmentDownloadUrl(
                          selectedCase.record.id,
                          att.id,
                        )}
                      >
                        Download private copy
                      </a>
                    </li>
                  ))}
                </ul>
              )}

              {selectedCase.record.status !== "CLOSED" && (
                <form
                  className="cases-form-grid"
                  onSubmit={handleUploadAttachment}
                >
                  <label>
                    Evidence file (.pdf, .png, .jpg, .txt · max 10 MiB)
                    <input
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg,.txt"
                      onChange={(e) =>
                        setAttachmentFile(e.target.files?.[0] ?? null)
                      }
                    />
                  </label>
                  <label>
                    Description
                    <input
                      maxLength={300}
                      value={attachmentDesc}
                      onChange={(e) => setAttachmentDesc(e.target.value)}
                    />
                  </label>
                  <div>
                    <button type="submit" disabled={busy || !attachmentFile}>
                      Upload private evidence
                    </button>
                  </div>
                </form>
              )}

              <div>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setSelectedCase(null)}
                >
                  Close panel
                </button>
              </div>
            </section>
          )}

          <details className="cases-card">
            <summary style={{ cursor: "pointer", fontWeight: 600 }}>
              Configure case categories
            </summary>
            <form className="cases-form-grid" onSubmit={handleCreateCategory}>
              <label>
                Category name
                <input
                  required
                  maxLength={150}
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                />
              </label>
              <label>
                Description
                <input
                  maxLength={500}
                  value={newCategoryDesc}
                  onChange={(e) => setNewCategoryDesc(e.target.value)}
                />
              </label>
              <div>
                <button type="submit" disabled={busy}>
                  Save category
                </button>
              </div>
            </form>
          </details>
        </>
      )}
    </section>
  );
}

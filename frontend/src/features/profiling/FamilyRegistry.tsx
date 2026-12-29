import { useEffect, useRef, useState, type FormEvent } from "react";
import axios from "axios";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../../api";
import { householdMapUrl } from "../gis/api";
import { householdError } from "./householdApi";

type Family = {
  id: string;
  household: string;
  label: string;
  is_active: boolean;
};
type Household = {
  id: string;
  label: string;
  reference: string;
  is_active: boolean;
};
type Member = {
  id: string;
  household: string;
  resident: string;
  family: string | null;
  valid_from: string;
  valid_to: string | null;
  relationship: string;
};
type Resident = {
  id: string;
  given_name: string;
  family_name: string;
  reference: string;
};
type Page<T> = { results: T[]; next: string | null };
async function all<T>(url: string, signal: AbortSignal) {
  const rows: T[] = [];
  for (let page = 1; ; page++) {
    const { data } = await api.get<Page<T>>(url, { params: { page }, signal });
    rows.push(...data.results);
    if (!data.next) return rows;
  }
}
const today = () => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());

  const value = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";

  return `${value("year")}-${value("month")}-${value("day")}`;
};

export default function FamilyRegistry({
  householdId,
  onChanged,
}: {
  householdId?: string;
  onChanged?: () => void;
}) {
  const [params, setParams] = useSearchParams();
  const familyId = params.get("family") ?? "";
  const [families, setFamilies] = useState<Family[]>([]);
  const [households, setHouseholds] = useState<Household[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [residents, setResidents] = useState<Resident[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [reconciliation, setReconciliation] = useState("");
  const reconciliationLock = useRef(false);
  const [search, setSearch] = useState("");
  const [household, setHousehold] = useState(householdId ?? "");
  const [selected, setSelected] = useState(familyId);
  const [editor, setEditor] = useState<{
    id?: string;
    label: string;
    household: string;
  } | null>(null);
  const [member, setMember] = useState("");
  const [target, setTarget] = useState("");
  const [effective, setEffective] = useState(today());
  const mutation = useRef<AbortController | null>(null);
  useEffect(() => {
    setBusy(false);
    setEditor(null);
    if (householdId) setHousehold(householdId);
    return () => mutation.current?.abort();
  }, [householdId]);
  useEffect(() => {
    setSelected(familyId);
  }, [familyId]);
  useEffect(() => {
    setMember("");
    setTarget(selected);
    setEffective(today());
  }, [selected]);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setFamilies([]);
    setHouseholds([]);
    setMembers([]);
    setResidents([]);
    Promise.all([
      all<Family>("families/", controller.signal),
      all<Household>("households/", controller.signal),
      all<Member>("household-memberships/", controller.signal),
      all<Resident>("residents/", controller.signal),
    ])
      .then(([f, h, m, r]) => {
        if (controller.signal.aborted) return;
        setFamilies(f);
        setHouseholds(h);
        setMembers(m);
        setResidents(r);
        setLoading(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setError(
            "Family registry could not be loaded. Check your staff permissions and backend connection, then retry.",
          );
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [refresh]);
  const active = families.find(
    (f) => f.id === selected && (!householdId || f.household === householdId),
  );
  const owner = households.find((h) => h.id === active?.household);
  const person = (id: string) => {
    const r = residents.find((item) => item.id === id);
    return r
      ? `${r.family_name}, ${r.given_name} (${r.reference})`
      : "Resident unavailable";
  };
  const currentDate = today();

  const current = members.filter(
    (m) =>
      m.valid_from <= currentDate &&
      (!m.valid_to || m.valid_to >= currentDate),
  );

  const scheduled = members.filter(
    (m) => m.valid_from > currentDate,
  );

  const ended = members.filter(
    (m) => !!m.valid_to && m.valid_to < currentDate,
  );

  const selectedMembership = current.find(
    (m) =>
      m.id === member &&
      m.household === active?.household &&
      !m.valid_to,
  );

  const mutationBlocked = busy || loading || !!reconciliation;
  const visibleFamilies = families.filter(
    (family) =>
      (!household || family.household === household) &&
      `${family.label} ${households.find((item) => item.id === family.household)?.label ?? ""}`
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  async function mutate(
    action: (signal: AbortSignal) => Promise<unknown>,
    message: string,
  ) {
    if (
      loading ||
      reconciliationLock.current ||
      (mutation.current && !mutation.current.signal.aborted)
    )
      return;
    const controller = new AbortController();
    mutation.current = controller;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api.get("auth/csrf/", { signal: controller.signal });
      controller.signal.throwIfAborted();
      await action(controller.signal);
      controller.signal.throwIfAborted();
      setNotice(message);
      setMember("");
      setEffective(today());
      setLoading(true);
      setRefresh((n) => n + 1);

      try {
        onChanged?.();
      } catch {
        setNotice(`${message} Refresh related records before continuing.`);
      }
    } catch (caught) {
      if (!controller.signal.aborted) {
        const status = axios.isAxiosError(caught)
          ? caught.response?.status
          : undefined;
        setError(
          status === 403
            ? "Your account is not permitted to change these family records."
            : status === 401
              ? "Your staff session expired. Sign in again before changing family records."
              : status === 404
                ? "This family or membership is no longer available. Refresh the registry."
                : householdError(caught),
);
if (
  status === undefined ||
  status === 408 ||
  status === 409 ||
  status >= 500
) {
  reconciliationLock.current = true;
  setReconciliation(
    "The operation could not be confirmed. Review refreshed family and membership records before making another change.",
  );
  setEditor(null);
  setMember("");
  setLoading(true);
  setRefresh((n) => n + 1);
} else if (status === 404) {
  setEditor(null);
  setMember("");
  setLoading(true);
  setRefresh((n) => n + 1);
}
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      if (mutation.current === controller) mutation.current = null;
    }
  }
  function save(event: FormEvent) {
    event.preventDefault();
    if (!editor || mutationBlocked) return;

    const label = editor.label.trim();
    const existing = editor.id
      ? families.find((family) => family.id === editor.id)
      : undefined;

    if (!label || label.length > 150) {
      setError("Enter a family label of 1 to 150 characters.");
      return;
    }

    if (
      !editor.household ||
      (householdId && editor.household !== householdId) ||
      (editor.id &&
        (!existing || existing.household !== editor.household)) ||
      (!editor.id &&
        !households.some(
          (h) => h.id === editor.household && h.is_active,
        ))
    ) {
      setError("Choose an eligible household for this family.");
      return;
    }

    void mutate(async (signal) => {
      const payload = editor.id
        ? { label }
        : { label, household: editor.household };
      const { data } = editor.id
        ? await api.patch<Family>(`families/${editor.id}/`, payload, { signal })
        : await api.post<Family>("families/", payload, { signal });
      signal.throwIfAborted();

      if (
        !data ||
        typeof data.id !== "string" ||
        !data.id ||
        data.household !== editor.household ||
        data.label !== label ||
        typeof data.is_active !== "boolean" ||
        (editor.id && data.id !== editor.id)
      ) {
        throw new Error("Unexpected family save response.");
      }

      setSelected(data.id);
      setParams({ family: data.id });
      setEditor(null);
    }, "Family saved to the database.");
  }
  function changeFamilyStatus() {
    if (!active || mutationBlocked) return;

    const nextStatus = !active.is_active;

    if (
      !window.confirm(
        nextStatus
          ? `Restore ${active.label}? Historical memberships remain unchanged.`
          : `Archive ${active.label}? Historical records will be retained.`,
      )
    )
      return;

    void mutate(async (signal) => {
      const { data } = await api.patch<Family>(
        `families/${active.id}/`,
        { is_active: nextStatus },
        { signal },
      );

      signal.throwIfAborted();

      if (
        !data ||
        data.id !== active.id ||
        data.household !== active.household ||
        data.is_active !== nextStatus
      ) {
        throw new Error("Unexpected family lifecycle response.");
      }
    }, nextStatus ? "Family restored." : "Family archived; history retained.");
  }

  function assignMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (mutationBlocked) return;

    if (
      !active?.is_active ||
      !owner?.is_active ||
      !selectedMembership
    ) {
      setError("Choose an eligible current household membership.");
      return;
    }

    if (
      target &&
      !families.some(
        (family) =>
          family.id === target &&
          family.household === active.household &&
          family.is_active,
      )
    ) {
      setError("Choose an active family in the same household.");
      return;
    }

    if ((target || null) === selectedMembership.family) {
      setError("This member already has the selected family assignment.");
      return;
    }

    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(effective) ||
      effective <= selectedMembership.valid_from ||
      effective > currentDate
    ) {
      setError(
        "Choose an effective date after the membership began and no later than today.",
      );
      return;
    }

    void mutate(
      (signal) =>
        api.post(
          `household-memberships/${selectedMembership.id}/family/`,
          {
            family: target || null,
            effective_date: effective,
          },
          { signal },
        ),
      "Family assignment saved; previous segment retained.",
    );
  }

  return (
    <section className="panel family-registry" aria-label="Family registry">
      <p className="eyebrow">COMMUNITY RECORDS</p>
      <h1>Family registry</h1>
      <p>
        Families group household members. Residents, households and housing
        units remain separate records.
      </p>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {reconciliation && (
        <section className="notice" aria-label="Family operation review">
          <h3>Review required</h3>
          <p>{reconciliation}</p>
          <button
            type="button"
            disabled={busy || loading || !!error}
            onClick={() => {
              reconciliationLock.current = false;
              setReconciliation("");
              setNotice("Registry review acknowledged.");
            }}
          >
            I reviewed the refreshed records
          </button>
        </section>
      )}
      <button
        disabled={busy || loading}
        onClick={() => setRefresh((n) => n + 1)}
      >
        Refresh registry
      </button>
      {loading ? (
        <p role="status">Loading database families…</p>
      ) : error && families.length === 0 ? null : (
        <>
          <label>
            Search families
            <input value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          {!householdId && (
            <label>
              Household
              <select
                disabled={mutationBlocked}
                value={household}
                onChange={(e) => {
                  setHousehold(e.target.value);
                  setSelected("");
                  setParams({});
                }}
              >
                <option value="">All households</option>
                {households.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.label} · {h.reference}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            disabled={mutationBlocked}
            onClick={() =>
              setEditor({ label: "", household: householdId ?? household })
            }
          >
            Add family
          </button>
          {editor && (
            <form onSubmit={save}>
              <fieldset disabled={mutationBlocked}>
                <legend>{editor.id ? "Edit family" : "New family"}</legend>
                <label>
                  Family label
                  <input
                    required
                    maxLength={150}
                    value={editor.label}
                    onChange={(e) =>
                      setEditor({ ...editor, label: e.target.value })
                    }
                  />
                </label>
                <label>
                  Household
                  <select
                    required
                    disabled={!!editor.id || !!householdId}
                    value={editor.household}
                    onChange={(e) =>
                      setEditor({ ...editor, household: e.target.value })
                    }
                  >
                    <option value="">Choose household</option>
                    {households
                      .filter((h) => h.is_active || h.id === editor.household)
                      .map((h) => (
                        <option key={h.id} value={h.id}>
                          {h.label} · {h.reference}
                        </option>
                      ))}
                  </select>
                </label>
                <button type="submit">Save family</button>
                <button type="button" onClick={() => setEditor(null)}>
                  Cancel
                </button>
              </fieldset>
            </form>
          )}
          <p className="registry-scroll-hint">
            Scroll the table to see all columns.
          </p>
          <div
            className="registry-table-scroll"
            role="region"
            aria-label="Family records"
            tabIndex={0}
          >
            <table>
              <thead>
                <tr>
                  <th>Family</th>
                  <th>Household</th>
                  <th>Current members</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {visibleFamilies.map((f) => (
                  <tr key={f.id}>
                    <td>
                      <button
                        disabled={mutationBlocked}
                        onClick={() => {
                          setSelected(f.id);
                          setParams({ family: f.id });
                          setMember("");
                          setTarget(f.id);
                        }}
                      >
                        {f.label}
                      </button>
                    </td>
                    <td>
                      <Link to={`/households/${f.household}`}>
                        {households.find((h) => h.id === f.household)?.label ??
                          f.household}
                      </Link>
                    </td>
                    <td>{current.filter((m) => m.family === f.id).length}</td>
                    <td>{f.is_active ? "Active" : "Archived"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {families.length === 0 && <p>No database families registered.</p>}
          {families.length > 0 && visibleFamilies.length === 0 && (
            <div role="status">
              <p>No families match these filters.</p>
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  if (!householdId) setHousehold("");
                }}
              >
                Clear family filters
              </button>
            </div>
          )}
          {familyId && !active && (
            <p role="status">
              This family is unavailable. Choose an available family from the
              registry.
            </p>
          )}
          {active && (
            <section aria-label="Selected family">
              <h2>{active.label}</h2>
              <p>Status: {active.is_active ? "Active" : "Archived"}</p>
              {owner && !owner.is_active && (
                <p role="status">The owning household is archived.</p>
              )}
              {owner && (
                <p>
                  <Link to={householdMapUrl(owner.id)}>
                    View family household on map
                  </Link>
                </p>
              )}
              <button
                disabled={mutationBlocked}
                onClick={() =>
                  setEditor({
                    id: active.id,
                    label: active.label,
                    household: active.household,
                  })
                }
              >
                Edit label
              </button>
              <button
                disabled={mutationBlocked}
                onClick={changeFamilyStatus}
              >
                {active.is_active ? "Archive family" : "Restore family"}
              </button>
              <h3>
                Current members ({current.filter((m) => m.family === active.id).length})
              </h3>
              {!current.some((m) => m.family === active.id) && (
                <p>No current family members.</p>
              )}
              <ul>
                {current
                  .filter((m) => m.family === active.id)
                  .map((m) => (
                    <li key={m.id}>
                      <Link to={`/residents/${m.resident}`}>
                        {person(m.resident)}
                      </Link>{" "}
                      · {m.relationship}
                    </li>
                  ))}
              </ul>
              <form onSubmit={assignMember}>
                <fieldset
                  disabled={mutationBlocked || !active.is_active || !owner?.is_active}
                >
                  <legend>Assign or move household member</legend>
                  <label>
                    Household member
                    <select
                      required
                      value={member}
                      onChange={(e) => setMember(e.target.value)}
                    >
                      <option value="">Choose member</option>
                      {current
                        .filter(
                          (m) =>
                            m.household === active.household && !m.valid_to,
                        )
                        .map((m) => (
                          <option key={m.id} value={m.id}>
                            {person(m.resident)}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    Family
                    <select
                      value={target}
                      onChange={(e) => setTarget(e.target.value)}
                    >
                      <option value="">Unassigned</option>
                      {families
                        .filter(
                          (f) =>
                            f.household === active.household && f.is_active,
                        )
                        .map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.label}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    Effective date
                    <input
                      required
                      type="date"
                      max={today()}
                      value={effective}
                      onChange={(e) => setEffective(e.target.value)}
                    />
                  </label>
                  <p>
                    Choose a date after the current membership began.
                    Reassignment preserves the previous membership segment.
                    Unassigned removes the family association, not the
                    household membership. To admit a new household member,
                    open the household record.
                  </p>
                  <button type="submit">Save assignment</button>
                </fieldset>
              </form>
              {scheduled.some((m) => m.family === active.id) && (
                <details>
                  <summary>Scheduled memberships</summary>
                  <ul>
                    {scheduled
                      .filter((m) => m.family === active.id)
                      .map((m) => (
                        <li key={m.id}>
                          {person(m.resident)} · Starts {m.valid_from}
                        </li>
                      ))}
                  </ul>
                </details>
              )}
              <details>
                <summary>Ended membership history</summary>
                <ul>
                  {ended
                    .filter((m) => m.family === active.id)
                    .map((m) => (
                      <li key={m.id}>
                        {person(m.resident)} · {m.valid_from} to{" "}
                        {m.valid_to}
                      </li>
                    ))}
                </ul>
              </details>
            </section>
          )}
        </>
      )}
    </section>
  );
}

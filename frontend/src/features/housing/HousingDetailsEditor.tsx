import { useEffect, useRef, useState, type FormEvent } from "react";
import axios from "axios";
import { api } from "../../api";
import { PROPERTY_TYPES } from "../gis/properties";
import { BUILDING_USE_OPTIONS } from "../profiling/buildingUses";
import type { HousingUnit } from "./types";
import "./housing-editor.css";

type Draft = Pick<HousingUnit, "label" | "house_number" | "address_text"> & {
  property_type: string;
  building_use: string;
};
const draftFor = (unit: HousingUnit): Draft => ({
  label: unit.label,
  house_number: unit.house_number || "",
  address_text: unit.address_text || "",
  property_type: unit.property_type || "",
  building_use: unit.building_use ?? "Not recorded",
});

function saveError(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status;
    if (status === 401)
      return "Your session expired. Sign in again before saving housing details.";
    if (status === 403)
      return "Your account is not permitted to edit this housing unit.";
    if (status === 404)
      return "This housing unit is unavailable. Refresh the directory to review it.";
    if (status === 409)
      return "The record changed. Review the current housing details before retrying.";
    if (status === 400)
      return "Check the housing label, house number, address and property type. Your edits are still here.";
  }
  return "The server could not confirm the save. Review the current housing details before retrying.";
}

/** Metadata only: occupants and spatial revisions retain their existing workflows. */
export default function HousingDetailsEditor({
  unit,
  onSaved,
  disabled = false,
  onPendingChange,
}: {
  unit: HousingUnit;
  onSaved: (unit: HousingUnit) => void;
  disabled?: boolean;
  onPendingChange?: (pending: boolean) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() => draftFor(unit));
  const baseline = useRef(draftFor(unit));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const patch = Object.fromEntries(
    Object.entries(draft)
      .map(([key, value]) => [
        key,
        key === "property_type" || key === "building_use"
          ? value
          : value.trim(),
      ])
      .filter(([key, value]) => value !== baseline.current[key as keyof Draft]),
  ) as Partial<Draft>;
  const dirty = Object.keys(patch).length > 0;

  function open() {
    baseline.current = draftFor(unit);
    setDraft(baseline.current);
    setError("");
    setNotice("");
    setEditing(true);
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || pending || !dirty || request.current) return;
    if (!draft.label.trim()) {
      setError("Enter a housing unit label.");
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    onPendingChange?.(true);
    setError("");
    setNotice("");
    try {
      await api.get("auth/csrf/", { signal: controller.signal });
      controller.signal.throwIfAborted();
      const { data } = await api.patch<HousingUnit>(
        `housing-units/${encodeURIComponent(unit.id)}/`,
        patch,
        { signal: controller.signal },
      );
      controller.signal.throwIfAborted();
      onSaved(data);
      setEditing(false);
      setNotice("Housing details saved.");
    } catch (failure) {
      if (!controller.signal.aborted) setError(saveError(failure));
    } finally {
      if (!controller.signal.aborted) {
        setPending(false);
        onPendingChange?.(false);
      }
      if (request.current === controller) request.current = null;
    }
  }
  return (
    <section
      className="housing-details-editor"
      aria-label="Edit housing information"
    >
      {!editing ? (
        <button
          type="button"
          className="secondary"
          disabled={disabled}
          onClick={open}
        >
          Edit housing details
        </button>
      ) : (
        <form onSubmit={submit}>
          <fieldset disabled={pending || disabled}>
            <legend>Edit saved housing details</legend>
            <label>
              Housing unit label
              <input
                required
                maxLength={150}
                value={draft.label}
                onChange={(event) =>
                  setDraft({ ...draft, label: event.target.value })
                }
              />
            </label>
            <label>
              House number
              <input
                maxLength={50}
                value={draft.house_number}
                onChange={(event) =>
                  setDraft({ ...draft, house_number: event.target.value })
                }
              />
            </label>
            <label>
              Address
              <textarea
                maxLength={500}
                rows={3}
                value={draft.address_text}
                onChange={(event) =>
                  setDraft({ ...draft, address_text: event.target.value })
                }
              />
            </label>
            <label>
              Property type
              <select
                value={draft.property_type}
                onChange={(event) =>
                  setDraft({ ...draft, property_type: event.target.value })
                }
              >
                {!PROPERTY_TYPES[baseline.current.property_type] && (
                  <option value={baseline.current.property_type}>
                    Not recorded / unavailable value (unchanged)
                  </option>
                )}
                {Object.entries(PROPERTY_TYPES).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Building use
              <select
                value={draft.building_use}
                onChange={(event) =>
                  setDraft({ ...draft, building_use: event.target.value })
                }
              >
                {BUILDING_USE_OPTIONS.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
            <p>
              These details belong to the physical housing unit and apply to
              every household sharing it. Household assignments and map
              locations are managed separately.
            </p>
            {error && <p role="alert">{error}</p>}
            <div className="housing-editor-actions">
              <button type="submit" disabled={!dirty}>
                {pending ? "Saving housing details…" : "Save housing details"}
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setEditing(false);
                  setError("");
                }}
              >
                Cancel editing
              </button>
            </div>
          </fieldset>
        </form>
      )}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}

import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api";
import { readPages } from "./properties";
import type { MapHousehold } from "./api";

const RELATION_REQUEST_LIMIT = 4;

function createRelationLimiter(signal: AbortSignal) {
  let active = 0;
  const waiting: Array<() => void> = [];

  function drain() {
    while (active < RELATION_REQUEST_LIMIT && waiting.length) {
      waiting.shift()?.();
    }
  }

  return function run<T>(request: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = () => {
        if (signal.aborted) {
          reject(signal.reason);
          return;
        }

        active++;

        void Promise.resolve()
          .then(() => {
            signal.throwIfAborted();
            return request();
          })
          .then(resolve, reject)
          .finally(() => {
            active--;
            drain();
          });
      };

      waiting.push(start);
      drain();
    });
  };
}

type Family = { id: string; label: string; is_active: boolean };
type Membership = {
  resident: string;
  valid_from: string;
  valid_to: string | null;
};
type Resident = {
  id: string;
  reference: string;
  given_name: string;
  family_name: string;
};
export default function PropertyRelations({
  households,
}: {
  households: MapHousehold[];
}) {
  const [families, setFamilies] = useState<Family[] | null>(null);
  const [residents, setResidents] = useState<Resident[] | null>(null);
  const [familyError, setFamilyError] = useState(false);
  const [residentError, setResidentError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const run = createRelationLimiter(controller.signal);
    setFamilies(null);
    setResidents(null);
    setFamilyError(false);
    setResidentError(false);
    void Promise.all(
      households.map((h) =>
        run(() =>
          readPages<Family>("families/", controller.signal, {
            household: h.id,
          }),
        ),
      ),
    )
      .then((rows) => {
        if (!controller.signal.aborted)
          setFamilies([
            ...new Map(rows.flat().map((row) => [row.id, row])).values(),
          ]);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFamilyError(true);
      });
    void (async () => {
      const rows = (
        await Promise.all(
          households.map((h) =>
            run(() =>
              readPages<Membership>(
                "household-memberships/",
                controller.signal,
                { household: h.id },
              ),
            ),
          ),
        )
      ).flat();
      const date = new Date().toLocaleDateString("en-CA", {
        timeZone: "Asia/Manila",
      });
      const ids = [
        ...new Set(
          rows
            .filter(
              (r) =>
                r.valid_from <= date && (!r.valid_to || r.valid_to >= date),
            )
            .map((r) => r.resident),
        ),
      ];
      const people = await Promise.all(
        ids.map(
          async (id) =>
            (
              await run(() =>
                api.get<Resident>(`residents/${encodeURIComponent(id)}/`, {
                  signal: controller.signal,
                }),
              )
            ).data,
        ),
      );
      if (!controller.signal.aborted) setResidents(people);
    })().catch(() => {
      if (!controller.signal.aborted) setResidentError(true);
    });
    return () => controller.abort();
  }, [households]);
  return (
    <>
      <h3>Linked households ({households.length})</h3>
      {households.length ? (
        <ul>
          {households.map((h) => (
            <li key={h.id}>
              <Link to={`/households/${h.id}`}>
                View Household / {h.label} / {h.reference}
              </Link>
              {!h.is_active && " · Inactive"}
            </li>
          ))}
        </ul>
      ) : (
        <p>
          No current household link is recorded. This does not establish
          physical vacancy.
        </p>
      )}
      <h3>Family groups</h3>
      {familyError ? (
        <p role="status">
          Family details unavailable. Check your staff permissions or
          connection.
        </p>
      ) : families === null ? (
        <p>Loading authorized family groups…</p>
      ) : (
        <>
          <p>
            {families.filter((r) => r.is_active).length} active family groups
            across linked households.
          </p>
          <ul>
            {families.map((f) => (
              <li key={f.id}>
                <Link to={`/families?family=${encodeURIComponent(f.id)}`}>
                  {f.label}
                </Link>
                {!f.is_active && " · Archived"}
              </li>
            ))}
          </ul>
        </>
      )}
      <h3>Current household members</h3>
      {residentError ? (
        <p role="status">
          Resident details unavailable. Check your staff permissions or
          connection.
        </p>
      ) : residents === null ? (
        <p>Loading authorized member details…</p>
      ) : (
        <>
          <p>{residents.length} distinct current members.</p>
          <ul>
            {residents.map((r) => (
              <li key={r.id}>
                <Link to={`/residents/${r.id}`}>
                  {r.family_name}, {r.given_name} · {r.reference}
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

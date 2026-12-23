import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import axios from "axios";
import { api } from "../../api";

const roleLabels = {
  system_admin: "System Administrator",
  barangay_admin: "Barangay Administrator",
  barangay_staff: "Barangay Staff",
  health_worker: "Health Worker",
} as const;

type Role = keyof typeof roleLabels;
type Decision = "allowed" | "restricted" | "denied";

type Permission = {
  capability: string;
  decision: Decision;
};

type RolePolicy = {
  role: Role;
  capabilities: Permission[];
};

const decisions: Decision[] = [
  "allowed",
  "restricted",
  "denied",
];

const categories: Record<string, string> = {
  account: "Account administration",
  session: "Security and sessions",
  security: "Security and sessions",
  audit: "Audit and accountability",
  resident: "Resident records",
  household: "Households and families",
  family: "Households and families",
  membership: "Households and families",
  housing: "Housing and registry",
  registry: "Housing and registry",
  form: "Barangay forms",
  gis: "GIS and field operations",
  offline: "GIS and field operations",
  health: "Health services",
  social_assistance: "Social assistance",
  dashboard: "Dashboard and reports",
  report: "Dashboard and reports",
};

function titleCase(value: string) {
  return value
    .replace(/[._]/g, " ")
    .replace(/\\b\\w/g, (letter) => letter.toUpperCase());
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function validatePolicy(value: unknown): RolePolicy[] {
  const invalid = () => new Error("Invalid role policy response.");

  if (!isObject(value) || !Array.isArray(value.roles)) {
    throw invalid();
  }

  const result: RolePolicy[] = [];
  const seenRoles = new Set<string>();
  let expectedCapabilities: Set<string> | undefined;

  for (const item of value.roles) {
    if (
      !isObject(item) ||
      typeof item.role !== "string" ||
      !Object.prototype.hasOwnProperty.call(roleLabels, item.role) ||
      seenRoles.has(item.role) ||
      !Array.isArray(item.capabilities) ||
      item.capabilities.length === 0
    ) {
      throw invalid();
    }

    const capabilities: Permission[] = [];
    const seen = new Set<string>();

    for (const entry of item.capabilities) {
      if (
        !isObject(entry) ||
        typeof entry.capability !== "string" ||
        !/^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*)+$/.test(entry.capability) ||
        seen.has(entry.capability) ||
        typeof entry.decision !== "string" ||
        !decisions.includes(entry.decision as Decision)
      ) {
        throw invalid();
      }

      seen.add(entry.capability);
      capabilities.push({
        capability: entry.capability,
        decision: entry.decision as Decision,
      });
    }

    if (
      expectedCapabilities &&
      (seen.size !== expectedCapabilities.size ||
        [...seen].some((name) => !expectedCapabilities!.has(name)))
    ) {
      throw invalid();
    }

    expectedCapabilities ??= seen;
    seenRoles.add(item.role);

    result.push({
      role: item.role as Role,
      capabilities,
    });
  }

  if (seenRoles.size !== Object.keys(roleLabels).length) {
    throw invalid();
  }

  return result;
}

export default function RolePolicyViewer({
  username,
}: {
  username: string;
}) {
  const [selected, setSelected] = useState<Role>("system_admin");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");

  const policy = useQuery({
    queryKey: ["administrator-role-policies", username],
    queryFn: async ({ signal }) => {
      const response = await api.get<unknown>(
        "administration/accounts/role-policies/",
        { signal },
      );
      return validatePolicy(response.data);
    },
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });

  const current =
    policy.isSuccess &&
    !policy.isError &&
    policy.isFetchedAfterMount &&
    !policy.isFetching &&
    policy.fetchStatus === "idle"
      ? policy.data.find((item) => item.role === selected)
      : undefined;

  const groups = new Map<string, Permission[]>();
  const normalized = search.trim().toLowerCase();

  for (const item of current?.capabilities ?? []) {
    const category =
      categories[item.capability.split(".")[0]] ?? "Other capabilities";

    if (
      (filter !== "all" && item.decision !== filter) ||
      ![
        item.capability,
        titleCase(item.capability),
        category,
      ].some((text) => text.toLowerCase().includes(normalized))
    ) {
      continue;
    }

    const entries = groups.get(category) ?? [];
    entries.push(item);
    groups.set(category, entries);
  }

  const status = axios.isAxiosError(policy.error)
    ? policy.error.response?.status
    : undefined;

  return (
    <section className="bims-admin-panel bims-role-policy">
      <h2>Defined account roles</h2>
      <p>
        Review the access policy defined for each system role.
        This section is read-only.
      </p>

      {policy.isError ? (
        <div role="alert" className="bims-policy-notice">
          <p>
            {status === 401 || status === 403
              ? "Your administrator session could not authorize this request."
              : status === 404
                ? "The role policy service is not available."
                : "Unable to retrieve a valid role policy."}
          </p>
          <button type="button" onClick={() => void policy.refetch()}>
            Retry
          </button>
        </div>
      ) : !current ? (
        <p role="status">
          {policy.fetchStatus === "paused"
            ? "An online connection is required."
            : "Loading role policies..."}
        </p>
      ) : (
        <>
          <div className="bims-policy-roles" role="group" aria-label="System roles">
            {(Object.keys(roleLabels) as Role[]).map((role) => {
              const entry = policy.data?.find((item) => item.role === role);
              return (
                <button
                  type="button"
                  key={role}
                  aria-pressed={selected === role}
                  onClick={() => setSelected(role)}
                >
                  <strong>{roleLabels[role]}</strong>
                  <span>{entry?.capabilities.length ?? 0} capabilities</span>
                </button>
              );
            })}
          </div>

          <h3>{roleLabels[selected]}</h3>

          <div className="bims-policy-counts">
            {decisions.map((decision) => (
              <div key={decision} data-decision={decision}>
                <span>{titleCase(decision)}</span>
                <strong>
                  {current.capabilities.filter(
                    (item) => item.decision === decision,
                  ).length}
                </strong>
              </div>
            ))}
          </div>

          <div className="bims-policy-notice">
            <p><strong>Allowed:</strong> permitted by the defined role policy.</p>
            <p><strong>Restricted:</strong> requires additional authorization.</p>
            <p><strong>Denied:</strong> prohibited under the defined role policy.</p>
            <p>
              These decisions do not establish an individual account's
              effective access or confirm operational endpoint enforcement.
            </p>
          </div>

          <div className="bims-policy-filters">
            <label>
              Search permissions
              <input
                type="search"
                value={search}
                maxLength={150}
                placeholder="Search capability or module"
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            <label>
              Decision
              <select
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
              >
                <option value="all">All decisions</option>
                {decisions.map((decision) => (
                  <option key={decision} value={decision}>
                    {titleCase(decision)}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" onClick={() => void policy.refetch()}>
              Refresh policy
            </button>
          </div>

          <p role="status">
            {Array.from(groups.values()).reduce(
              (count, items) => count + items.length, 0,
            )} of {current.capabilities.length} capabilities
          </p>

          {groups.size === 0 && <p>No matching permissions.</p>}

          {[...groups.entries()].map(([category, entries]) => (
            <div className="bims-policy-category" key={category}>
              <h4>{category}</h4>
              <table aria-label={category + " permissions"}>
                <thead>
                  <tr>
                    <th scope="col">Capability</th>
                    <th scope="col">Decision</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((item) => (
                    <tr key={item.capability}>
                      <td>
                        <strong>{titleCase(item.capability)}</strong>
                        <small>{item.capability}</small>
                      </td>
                      <td data-decision={item.decision}>
                        {titleCase(item.decision)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </>
      )}

      <p className="bims-policy-footer">
        Capability grant management is not yet available.
      </p>
    </section>
  );
}

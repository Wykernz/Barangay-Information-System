import { useEffect, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api";

const categories = {
  accounts: "Accounts",
  permissions: "Permissions",
  credentials: "Credentials",
  authenticator: "Authenticator",
  sessions: "Sessions",
} as const;

const outcomes = {
  success: "Successful",
  denied: "Denied",
  recorded: "Recorded",
} as const;

type EventScope = "security-events" | "administrative-audit";

const eventViews = {
  "security-events": {
    heading: "Recorded security activity",
    description:
      "Review recorded account, credential and access-security events.",
    endpoint: "administration/accounts/security-events/",
    region: "Recorded security events",
    notice:
      "Only recorded events are shown. This is not a live intrusion detection system.",
  },
  "administrative-audit": {
    heading: "Administrative activity",
    description:
      "Review recorded administrative actions and accountability.",
    endpoint: "administration/accounts/administrative-audit/",
    region: "Administrative audit records",
    notice:
      "Read-only administrative records. Operational audit records and raw metadata are excluded.",
  },
} as const;

type Category = keyof typeof categories;
type Outcome = keyof typeof outcomes;

type SecurityEvent = {
  id: string;
  occurred_at: string;
  action: string;
  label: string;
  category: Category;
  outcome: Outcome;
  actor_username: string | null;
};

type EventPage = {
  page: number;
  page_size: number;
  has_previous: boolean;
  has_next: boolean;
  results: SecurityEvent[];
};

function isEvent(value: unknown): value is SecurityEvent {
  if (!value || typeof value !== "object") return false;

  const event = value as Record<string, unknown>;

  return (
    Object.keys(event).length === 7 &&
    typeof event.id === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(event.id) &&
    typeof event.occurred_at === "string" &&
    Number.isFinite(Date.parse(event.occurred_at)) &&
    typeof event.action === "string" &&
    event.action.startsWith("accounts.") &&
    typeof event.label === "string" &&
    event.label.length > 0 &&
    typeof event.category === "string" &&
    Object.prototype.hasOwnProperty.call(categories, event.category) &&
    typeof event.outcome === "string" &&
    Object.prototype.hasOwnProperty.call(outcomes, event.outcome) &&
    (
      event.actor_username === null ||
      typeof event.actor_username === "string"
    )
  );
}

function validatePage(value: unknown, page: number): EventPage {
  if (!value || typeof value !== "object") {
    throw new Error("Invalid security event response.");
  }

  const data = value as Record<string, unknown>;

  if (
    Object.keys(data).length !== 5 ||
    data.page !== page ||
    data.page_size !== 25 ||
    data.has_previous !== (page > 1) ||
    typeof data.has_next !== "boolean" ||
    !Array.isArray(data.results) ||
    data.results.length > 25 ||
    !data.results.every(isEvent) ||
    new Set(data.results.map((event) => event.id)).size !==
      data.results.length
  ) {
    throw new Error("Invalid security event response.");
  }

  return data as EventPage;
}

export default function SecurityEventsWorkspace({
  username,
  scope = "security-events",
}: {
  username: string;
  scope?: EventScope;
}) {
  const queryClient = useQueryClient();
  const view = eventViews[scope];

  const [draftSearch, setDraftSearch] = useState("");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [outcome, setOutcome] = useState("");
  const [page, setPage] = useState(1);
  const [online, setOnline] = useState(navigator.onLine);
  const [visible, setVisible] = useState(!document.hidden);

  useEffect(() => {
    const key = ["administration", username, scope];

    function clearPrivateEvents() {
      void queryClient.cancelQueries({ queryKey: key });
      queryClient.removeQueries({ queryKey: key });
    }

    function handleConnection() {
      setOnline(navigator.onLine);

      if (!navigator.onLine) {
        clearPrivateEvents();
      }
    }

    function handleVisibility() {
      setVisible(!document.hidden);

      if (document.hidden) {
        clearPrivateEvents();
      }
    }

    window.addEventListener("online", handleConnection);
    window.addEventListener("offline", handleConnection);
    document.addEventListener(
      "visibilitychange",
      handleVisibility,
    );

    return () => {
      window.removeEventListener("online", handleConnection);
      window.removeEventListener("offline", handleConnection);
      document.removeEventListener(
        "visibilitychange",
        handleVisibility,
      );

      clearPrivateEvents();
    };
  }, [queryClient, username, scope]);

  const events = useQuery({
    queryKey: [
      "administration",
      username,
      scope,
      page,
      category,
      outcome,
      search,
    ],
    queryFn: async ({ signal }) => {
      const response = await api.get(
        view.endpoint,
        {
          signal,
          params: {
            page,
            ...(category ? { category } : {}),
            ...(outcome ? { outcome } : {}),
            ...(search ? { search } : {}),
          },
        },
      );

      signal.throwIfAborted();

      if (response.status !== 200) {
        throw new Error("Security events unavailable.");
      }

      return validatePage(response.data, page);
    },
    enabled: online && visible,
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });

  const available =
    online &&
    visible &&
    events.isSuccess &&
    !events.isError &&
    !events.isFetching &&
    events.isFetchedAfterMount;

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSearch(draftSearch.trim());
    setPage(1);
  }

  function clearFilters() {
    setDraftSearch("");
    setSearch("");
    setCategory("");
    setOutcome("");
    setPage(1);
  }

  return (
    <section
      className="bims-admin-panel bims-admin-directory"
      aria-labelledby={`${scope}-heading`}
    >
      <div className="bims-admin-directory-heading">
        <h2 id={`${scope}-heading`}>{view.heading}</h2>
        <p className="bims-admin-muted">
          {view.description}
        </p>
        {scope === "administrative-audit" && (
          <p className="bims-admin-muted">
            Administrative records · Read-only access
          </p>
        )}
      </div>

      <form
        className="bims-admin-filters"
        onSubmit={submitSearch}
      >
        <label className="bims-admin-search-field">
          <span>Search events</span>
          <input
            type="search"
            placeholder="Event or username"
            value={draftSearch}
            maxLength={150}
            disabled={!online}
            onChange={(event) => setDraftSearch(event.target.value)}
          />
        </label>

        <label>
          <span>Category</span>
          <select
            value={category}
            disabled={!online}
            onChange={(event) => {
              setCategory(event.target.value);
              setPage(1);
            }}
          >
            <option value="">All categories</option>
            {Object.entries(categories).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </label>

        <label>
          <span>Outcome</span>
          <select
            value={outcome}
            disabled={!online}
            onChange={(event) => {
              setOutcome(event.target.value);
              setPage(1);
            }}
          >
            <option value="">All outcomes</option>
            {Object.entries(outcomes).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </label>

        <button type="submit" disabled={!online}>
          Search
        </button>

        <button type="button" onClick={clearFilters}>
          Clear filters
        </button>
      </form>

      <div className="bims-admin-toolbar">
        <span className="bims-admin-muted">
          Newest recorded events first
        </span>
        <button
          type="button"
          disabled={!online || !visible || events.isFetching}
          onClick={() => void events.refetch()}
        >
          Refresh
        </button>
      </div>

      {!online && (
        <p role="status">
          Event records require an online connection.
          Reconnect to retrieve current records.
        </p>
      )}

      {online && visible && events.isFetching && (
        <p role="status">Loading recorded events...</p>
      )}

      {online && visible && events.isError && (
        <p role="alert">
          Event records could not be retrieved.
          Verify your administrator access and try again.
        </p>
      )}

      {available && events.data && (
        <>
          {events.data.results.length === 0 ? (
            <p role="status">
              No recorded events match these filters.
            </p>
          ) : (
            <div
              className="bims-admin-table-wrap"
              tabIndex={0}
              role="region"
              aria-label={view.region}
            >
              <table>
                <thead>
                  <tr>
                    <th scope="col">Event</th>
                    <th scope="col">Actor</th>
                    <th scope="col">Category</th>
                    <th scope="col">Outcome</th>
                    <th scope="col">Recorded at</th>
                  </tr>
                </thead>

                <tbody>
                  {events.data.results.map((event) => (
                    <tr key={event.id}>
                      <td>{event.label}</td>
                      <td>
                        {event.actor_username ?? "Unavailable"}
                      </td>
                      <td>{categories[event.category]}</td>
                      <td>
                        <span
                          className="bims-admin-account-status"
                          data-tone={
                            event.outcome === "success"
                              ? "success"
                              : event.outcome === "denied"
                                ? "danger"
                                : "neutral"
                          }
                        >
                          {outcomes[event.outcome]}
                        </span>
                      </td>
                      <td>
                        <time dateTime={event.occurred_at}>
                          {new Date(
                            event.occurred_at,
                          ).toLocaleString()}
                        </time>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="bims-admin-pagination">
            <span aria-live="polite">
              Page {page} · {events.data.results.length} events
            </span>

            <button
              type="button"
              disabled={!events.data.has_previous}
              onClick={() => setPage((current) => current - 1)}
            >
              Previous
            </button>

            <button
              type="button"
              disabled={!events.data.has_next || page >= 10000}
              onClick={() => setPage((current) => current + 1)}
            >
              Next
            </button>
          </div>
        </>
      )}

      <p className="bims-admin-muted">
        Times are displayed in your browser's local time zone.
        {" "}{view.notice}
      </p>
    </section>
  );
}

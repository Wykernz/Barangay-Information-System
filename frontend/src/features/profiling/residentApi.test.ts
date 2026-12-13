// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../../api";
import {
  archiveResident,
  loadResidents,
  persistResident,
  residentError,
  restoreResident,
} from "./residentApi";

afterEach(() => vi.restoreAllMocks());

const response = {
  id: "resident-id",
  reference: "RES-SYNTHETIC",
  given_name: "Synthetic",
  family_name: "Test",
  verification_status: "unverified",
  created_at: "2026-11-21T01:00:00Z",
  is_archived: false,
};

function apiError(status: number, data: unknown = {}) {
  return {
    isAxiosError: true,
    response: { status, data },
  };
}

test("resident loading follows pagination and preserves generated identity", async () => {
  const get = vi
    .spyOn(api, "get")
    .mockResolvedValueOnce({
      data: { results: [response], next: "next-page" },
    })
    .mockResolvedValueOnce({
      data: {
        results: [{ ...response, id: "second" }],
        next: null,
      },
    });

  const rows = await loadResidents(new AbortController().signal);

  expect(rows).toHaveLength(2);

  expect(rows[0]).toMatchObject({
    id: "resident-id",
    personId: "RES-SYNTHETIC",
    _storage: "database",
    archived: "false",
  });

  expect(get.mock.calls[1][1]?.params).toEqual({ page: 2 });
});

test("new resident acquires CSRF and sends only editable base fields", async () => {
  const get = vi.spyOn(api, "get").mockResolvedValue({ data: {} });
  const post = vi.spyOn(api, "post").mockResolvedValue({ data: response });

  const saved = await persistResident({
    id: "temporary",
    firstName: "Synthetic",
    surname: "Test",
    email: "test@example.invalid",
    age: "99",
    personId: "FORGED",
    status: "Verified",
    registrationDate: "1900-01-01",
    lgbtIdentification: "private",
    archived: "true",
  });

  expect(get).toHaveBeenCalledWith("auth/csrf/");

  expect(post).toHaveBeenCalledWith("residents/", {
    given_name: "Synthetic",
    family_name: "Test",
    email: "test@example.invalid",
  });

  expect(saved.id).toBe("resident-id");
  expect(saved.archived).toBe("false");
});

test("database photo edits use multipart PATCH without replacing lifecycle or custom values", async () => {
  vi.spyOn(api, "get").mockResolvedValue({ data: {} });

  const patch = vi.spyOn(api, "patch").mockResolvedValue({
    data: { ...response, is_archived: true },
  });

  const photo = new File(["synthetic"], "test.png", {
    type: "image/png",
  });

  const saved = await persistResident(
    {
      id: "resident-id",
      _storage: "database",
      firstName: "Synthetic",
      archived: "true",
    },
    photo,
  );

  const [url, body] = patch.mock.calls[0];

  expect(url).toBe("residents/resident-id/");
  expect(body).toBeInstanceOf(FormData);
  expect((body as FormData).get("photo")).toBe(photo);
  expect((body as FormData).has("is_archived")).toBe(false);
  expect((body as FormData).has("values")).toBe(false);
  expect(saved.archived).toBe("true");
});

test.each(["true", "false"])(
  "ordinary database PATCH excludes archive flag %s",
  async (archived) => {
    vi.spyOn(api, "get").mockResolvedValue({ data: {} });

    const patch = vi.spyOn(api, "patch").mockResolvedValue({
      data: { ...response, is_archived: true },
    });

    const saved = await persistResident({
      id: "resident-id",
      _storage: "database",
      firstName: "Updated",
      archived,
    });

    expect(patch).toHaveBeenCalledWith("residents/resident-id/", {
      given_name: "Updated",
    });

    expect(saved.archived).toBe("true");
  },
);

test("CSRF failure prevents saving instead of falling back to local state", async () => {
  vi.spyOn(api, "get").mockRejectedValue(new Error("denied"));
  const post = vi.spyOn(api, "post");

  await expect(persistResident({ id: "temporary" })).rejects.toThrow("denied");

  expect(post).not.toHaveBeenCalled();
});

const lifecycleOperations = [
  {
    operation: "archive",
    execute: archiveResident,
    archived: true,
  },
  {
    operation: "restore",
    execute: restoreResident,
    archived: false,
  },
] as const;

test.each(lifecycleOperations)(
  "$operation uses its dedicated endpoint and server-confirmed state",
  async ({ operation, execute, archived }) => {
    const get = vi.spyOn(api, "get").mockResolvedValue({ data: {} });

    const post = vi.spyOn(api, "post").mockResolvedValue({
      data: { ...response, is_archived: archived },
    });

    const patch = vi.spyOn(api, "patch");

    const saved = await execute("resident-id");

    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith("auth/csrf/");

    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith(
      `residents/resident-id/${operation}/`,
      {},
    );

    expect(get.mock.invocationCallOrder[0]).toBeLessThan(
      post.mock.invocationCallOrder[0],
    );

    expect(patch).not.toHaveBeenCalled();

    expect(saved).toMatchObject({
      id: "resident-id",
      personId: "RES-SYNTHETIC",
      _storage: "database",
      archived: String(archived),
    });
  },
);

test.each(lifecycleOperations)(
  "$operation stops when CSRF acquisition fails",
  async ({ execute }) => {
    vi.spyOn(api, "get").mockRejectedValue(new Error("denied"));

    const post = vi.spyOn(api, "post");
    const patch = vi.spyOn(api, "patch");

    await expect(execute("resident-id")).rejects.toThrow("denied");

    expect(post).not.toHaveBeenCalled();
    expect(patch).not.toHaveBeenCalled();
  },
);

test.each(lifecycleOperations)(
  "$operation propagates API rejection without a fallback update",
  async ({ execute }) => {
    vi.spyOn(api, "get").mockResolvedValue({ data: {} });

    const failure = apiError(403, {
      detail: "Permission denied.",
    });

    const post = vi.spyOn(api, "post").mockRejectedValue(failure);
    const patch = vi.spyOn(api, "patch");

    await expect(execute("resident-id")).rejects.toBe(failure);

    expect(post).toHaveBeenCalledTimes(1);
    expect(patch).not.toHaveBeenCalled();
  },
);

test.each([
  "End or resolve current and scheduled household memberships before archiving this resident.",
  "End or resolve current and scheduled housing occupancies before archiving this resident.",
])("archive conflict preserves the backend explanation", async (detail) => {
  vi.spyOn(api, "get").mockResolvedValue({ data: {} });

  const failure = apiError(409, { detail });

  vi.spyOn(api, "post").mockRejectedValue(failure);

  const patch = vi.spyOn(api, "patch");

  await expect(archiveResident("resident-id")).rejects.toBe(failure);

  expect(residentError(failure)).toBe(detail);
  expect(patch).not.toHaveBeenCalled();
});

test("archive conflict without a detail has a readable fallback", () => {
  expect(residentError(apiError(409))).toContain("unresolved relationships");
});

test.each([
  [401, "session expired"],
  [403, "not permitted"],
  [404, "could not be found"],
] as const)(
  "HTTP %s produces an appropriate resident error",
  (status, message) => {
    expect(residentError(apiError(status))).toContain(message);
  },
);

test("ordinary validation errors preserve field-level explanations", () => {
  const failure = apiError(400, {
    birth_date: ["Birthdate is required."],
  });

  expect(residentError(failure)).toBe("birth_date: Birthdate is required.");
});

test("network failure advises checking server state before retrying", () => {
  const failure = {
    isAxiosError: true,
    message: "Network Error",
  };

  expect(residentError(failure)).toContain(
    "confirm its current state before retrying",
  );
});

test("unexpected errors produce a readable fallback", () => {
  expect(residentError(new Error("unexpected"))).toContain(
    "could not be confirmed",
  );
});

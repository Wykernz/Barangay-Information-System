// @vitest-environment jsdom

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { api } from "../../api";
import PermissionChangeForm from "./PermissionChangeForm";

vi.mock("../../api", () => ({
  api: { get: vi.fn(), post: vi.fn() },
}));

const recordId = "11111111-2222-4333-8444-555555555555";
const reference = "RES-123456789A";
const reason = "Reviewed resident access for assigned duties.";

const grant = {
  capability: "resident.view",
  resource: "resident",
  record_id: recordId,
  policy_compatible: true,
};

beforeEach(() => {
  vi.spyOn(window.navigator, "onLine", "get")
    .mockReturnValue(true);

  vi.spyOn(document, "hidden", "get")
    .mockReturnValue(false);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

function page(
  overrides: Partial<
    React.ComponentProps<typeof PermissionChangeForm>
  > = {},
) {
  const onSubmit = vi.fn();
  const onCancel = vi.fn();

  render(
    <PermissionChangeForm
      operation="grant"
      accountName="Synthetic Staff"
      username="synthetic-staff"
      accountId={2}
      revision="7"
      busy={false}
      onSubmit={onSubmit}
      onCancel={onCancel}
      {...overrides}
    />,
  );

  return { onSubmit, onCancel };
}

function fillReview() {
  fireEvent.change(
    screen.getByLabelText("Reason for permission change"),
    { target: { value: reason } },
  );

  fireEvent.click(
    screen.getByLabelText(/I have reviewed the account/),
  );

  fireEvent.change(
    screen.getByLabelText("Your authenticator code"),
    { target: { value: "123456" } },
  );
}

function confirm(operation = "assignment") {
  return screen.getByRole("button", {
    name: `Confirm ${operation}`,
  }) as HTMLButtonElement;
}

function mockLookup(overrides = {}) {
  vi.mocked(api.get).mockResolvedValue({ data: {} });

  vi.mocked(api.post).mockResolvedValue({
    status: 200,
    data: {
      account_id: 2,
      authorization_revision: "7",
      capability: "resident.view",
      resource: "resident",
      reference,
      record_id: recordId,
      display_name: "Synthetic Resident",
      ...overrides,
    },
  });
}

async function lookup() {
  fireEvent.change(
    screen.getByLabelText("Resident reference number"),
    { target: { value: reference } },
  );

  fireEvent.click(
    screen.getByRole("button", { name: "Find resident" }),
  );
}

test("assignment requires a verified resident", () => {
  const { onSubmit } = page();

  fillReview();

  expect(confirm().disabled).toBe(true);
  fireEvent.click(confirm());

  expect(onSubmit).not.toHaveBeenCalled();
});

test("invalid resident reference prevents lookup", () => {
  page();

  fireEvent.change(
    screen.getByLabelText("Resident reference number"),
    { target: { value: "INVALID" } },
  );

  const button = screen.getByRole("button", {
    name: "Find resident",
  }) as HTMLButtonElement;

  expect(button.disabled).toBe(true);
  fireEvent.click(button);

  expect(api.post).not.toHaveBeenCalled();
});

test("assignment submits exact verified record and revision", async () => {
  const { onSubmit } = page();

  mockLookup();
  await lookup();

  await screen.findByText("Synthetic Resident");

  expect(api.get).toHaveBeenCalledWith(
    "auth/csrf/",
    expect.objectContaining({
      signal: expect.any(AbortSignal),
    }),
  );

  expect(api.post).toHaveBeenCalledWith(
    "administration/accounts/2/permissions/resident-lookup/",
    {
      reference,
      expected_revision: "7",
    },
    expect.objectContaining({
      signal: expect.any(AbortSignal),
    }),
  );

  fillReview();
  expect(confirm().disabled).toBe(false);

  fireEvent.click(confirm());

  expect(onSubmit).toHaveBeenCalledTimes(1);

  expect(onSubmit).toHaveBeenCalledWith({
    capability: "resident.view",
    resource: "resident",
    record_id: recordId,
    expected_revision: "7",
    reason,
    code: "123456",
    review_confirmed: true,
  });

  expect(
    (screen.getByLabelText(
      "Your authenticator code",
    ) as HTMLInputElement).value,
  ).toBe("");

  expect(confirm().disabled).toBe(true);

  fireEvent.click(confirm());
  expect(onSubmit).toHaveBeenCalledTimes(1);
});

test("lookup rejects mismatched authorization revision", async () => {
  const { onSubmit } = page();

  mockLookup({ authorization_revision: "8" });
  await lookup();

  await screen.findByText("Resident lookup unavailable.");

  fillReview();

  expect(confirm().disabled).toBe(true);
  expect(onSubmit).not.toHaveBeenCalled();
});

test("lookup rejects a different target account", async () => {
  page();

  mockLookup({ account_id: 99 });
  await lookup();

  await screen.findByText("Resident lookup unavailable.");

  expect(
    screen.queryByText("Synthetic Resident"),
  ).toBeNull();

  expect(confirm().disabled).toBe(true);
});

test("changing resident reference invalidates review", async () => {
  page();

  mockLookup();
  await lookup();

  await screen.findByText("Synthetic Resident");

  fillReview();
  expect(confirm().disabled).toBe(false);

  fireEvent.change(
    screen.getByLabelText("Resident reference number"),
    { target: { value: "RES-AAAAAAAAAA" } },
  );

  expect(confirm().disabled).toBe(true);

  expect(
    screen.queryByText("Synthetic Resident"),
  ).toBeNull();
});

test("revocation submits exact stored permission", () => {
  const { onSubmit } = page({
    operation: "revoke",
    storedGrant: grant,
  });

  fillReview();

  expect(confirm("revocation").disabled).toBe(false);
  fireEvent.click(confirm("revocation"));

  expect(onSubmit).toHaveBeenCalledWith({
    capability: "resident.view",
    resource: "resident",
    record_id: recordId,
    expected_revision: "7",
    reason,
    code: "123456",
    review_confirmed: true,
  });

  expect(api.post).not.toHaveBeenCalled();
});

test("incompatible grant requires additional risk confirmation", () => {
  const { onSubmit } = page({
    operation: "revoke",
    storedGrant: {
      ...grant,
      policy_compatible: false,
    },
  });

  fillReview();

  expect(confirm("revocation").disabled).toBe(true);

  fireEvent.click(
    screen.getByLabelText(
      /I understand that this revocation may/,
    ),
  );

  expect(confirm("revocation").disabled).toBe(false);

  fireEvent.click(confirm("revocation"));

  expect(onSubmit).toHaveBeenCalledTimes(1);
});

test("offline event clears sensitive review information", async () => {
  const { onSubmit } = page({
    operation: "revoke",
    storedGrant: grant,
  });

  fillReview();

  expect(confirm("revocation").disabled).toBe(false);

  fireEvent(window, new Event("offline"));

  await waitFor(() => {
    expect(confirm("revocation").disabled).toBe(true);
  });

  expect(
    (screen.getByLabelText(
      "Your authenticator code",
    ) as HTMLInputElement).value,
  ).toBe("");

  expect(
    (screen.getByLabelText(
      "Reason for permission change",
    ) as HTMLTextAreaElement).value,
  ).toBe("");

  expect(onSubmit).not.toHaveBeenCalled();
});

test("invalid revision prevents permission submission", () => {
  const { onSubmit } = page({
    operation: "revoke",
    storedGrant: grant,
    revision: "0",
  });

  fillReview();

  expect(confirm("revocation").disabled).toBe(true);
  expect(onSubmit).not.toHaveBeenCalled();
});

test("preview mode cannot submit permission changes", () => {
  const { onSubmit } = page({
    operation: "revoke",
    storedGrant: grant,
    previewOnly: true,
  });

  fillReview();

  expect(confirm("revocation").disabled).toBe(true);
  expect(onSubmit).not.toHaveBeenCalled();
});

test("busy state prevents repeated permission submission", () => {
  const { onSubmit } = page({
    operation: "revoke",
    storedGrant: grant,
    busy: true,
  });

  const button = screen.getByRole("button", {
    name: "Saving...",
  }) as HTMLButtonElement;

  expect(button.disabled).toBe(true);
  expect(onSubmit).not.toHaveBeenCalled();
});

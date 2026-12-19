// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { api, getSession } from "./api";
import { reconcileOfflineOwner } from "./pwa/offlineVault";

vi.mock("./pwa/offlineVault", () => ({ reconcileOfflineOwner: vi.fn() }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

test("restricted legacy sessions purge their own previously prepared offline copy", async () => {
  vi.spyOn(api, "get").mockResolvedValue({
    data: { username: "synthetic-staff", password_change_required: true },
  });
  const result = await getSession();
  expect(result?.password_change_required).toBe(true);
  expect(reconcileOfflineOwner).toHaveBeenCalledWith(null, undefined);
});

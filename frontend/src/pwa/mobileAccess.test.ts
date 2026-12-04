import { expect, test } from "vitest";
import { mobileAccess, offlinePreparationAvailable } from "./mobileAccess";

test("phone access requires a browser-trusted HTTPS origin", () => {
  expect(mobileAccess("https:", "bims.example.test", true)).toBe(
    "trusted-https",
  );
  expect(mobileAccess("https:", "bims.example.test", false)).toBe("untrusted");
  expect(mobileAccess("http:", "192.0.2.10", false)).toBe("untrusted");
  expect(mobileAccess("http:", "localhost", true)).toBe("development");
});

test("offline personal records need both a secure context and encryption", () => {
  expect(offlinePreparationAvailable(true, true)).toBe(true);
  expect(offlinePreparationAvailable(false, true)).toBe(false);
  expect(offlinePreparationAvailable(true, false)).toBe(false);
});

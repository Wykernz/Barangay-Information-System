import { expect, test } from "vitest";
import { formatResidentDate, formatResidentTimestamp } from "./residentDates";

test("resident dates use unambiguous months without shifting date-only values", () => {
  expect(formatResidentDate("1990-06-15")).toBe("15 Jun 1990");
  expect(formatResidentTimestamp("2026-12-12T18:04:00Z")).toBe(
    "13 Dec 2026, 02:04 PHT",
  );
  expect(formatResidentTimestamp("2026-01-01")).toBe("01 Jan 2026");
  expect(formatResidentDate("2026-02-30")).toBe("Not recorded");
  expect(formatResidentTimestamp("not-a-date")).toBe("Not recorded");
});

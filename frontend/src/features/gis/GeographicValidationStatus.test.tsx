// @vitest-environment jsdom
import { afterEach, expect, test } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import GeographicValidationStatus from "./GeographicValidationStatus";

afterEach(cleanup);
test.each([
  ["INSIDE", "Inside barangay boundary"],
  ["OUTSIDE", "Outside barangay boundary"],
  ["UNCERTAIN", "GPS accuracy overlaps boundary"],
  ["UNKNOWN", "Geographic validation unavailable"],
] as const)("presents %s independently from verification", (state, label) => {
  render(<GeographicValidationStatus state={state} />);
  expect(screen.getByText(new RegExp(label)).textContent).toContain(
    "Staff verification is separate",
  );
});
test("missing authoritative evidence never becomes an inside decision", () => {
  render(<GeographicValidationStatus />);
  expect(screen.getByText(/Geographic validation unavailable/)).toBeTruthy();
  expect(screen.queryByText(/Inside barangay boundary/)).toBeNull();
});

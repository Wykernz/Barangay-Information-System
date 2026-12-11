// @vitest-environment jsdom

import { afterEach, expect, test } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import OfflineLocationPreview from "./OfflineLocationPreview";

afterEach(() => {
  cleanup();
});

test("empty coordinates do not display a location marker", () => {
  render(<OfflineLocationPreview latitude="" longitude="" accuracy="" />);

  expect(screen.getByText(/Enter valid latitude and longitude/)).toBeTruthy();

  expect(screen.queryByRole("img")).toBeNull();
});

test("valid coordinates display an unverified preview", () => {
  render(
    <OfflineLocationPreview
      latitude="12.067200"
      longitude="124.596300"
      accuracy="15"
    />,
  );

  expect(
    screen.getByRole("img", {
      name: "Proposed house location",
    }),
  ).toBeTruthy();

  expect(screen.getByText("12.067200")).toBeTruthy();

  expect(screen.getByText("124.596300")).toBeTruthy();

  expect(screen.getByText("Unverified", { exact: true })).toBeTruthy();

  expect(screen.getByText("±15 m")).toBeTruthy();
});

test("out-of-range coordinates are rejected", () => {
  render(
    <OfflineLocationPreview latitude="91" longitude="124" accuracy="10" />,
  );

  expect(screen.queryByRole("img")).toBeNull();
});

test("non-finite coordinates are rejected", () => {
  render(
    <OfflineLocationPreview
      latitude="Infinity"
      longitude="124"
      accuracy="10"
    />,
  );

  expect(screen.queryByRole("img")).toBeNull();
});

test("zero coordinates are valid", () => {
  render(<OfflineLocationPreview latitude="0" longitude="0" accuracy="" />);

  expect(screen.getByRole("img")).toBeTruthy();

  expect(screen.getAllByText("0.000000")).toHaveLength(2);
});

test("unknown accuracy does not invent an accuracy circle", () => {
  render(<OfflineLocationPreview latitude="12" longitude="124" accuracy="" />);

  expect(screen.getByText("Unknown")).toBeTruthy();

  expect(screen.queryByTestId("location-accuracy-circle")).toBeNull();
});

test("negative accuracy is treated as unknown", () => {
  render(
    <OfflineLocationPreview latitude="12" longitude="124" accuracy="-5" />,
  );

  expect(screen.getByText("Unknown")).toBeTruthy();

  expect(screen.queryByTestId("location-accuracy-circle")).toBeNull();
});

test("accuracy circle updates when accuracy changes", () => {
  const { rerender } = render(
    <OfflineLocationPreview latitude="12" longitude="124" accuracy="10" />,
  );

  const firstRadius = Number(
    screen.getByTestId("location-accuracy-circle").getAttribute("r"),
  );

  rerender(
    <OfflineLocationPreview latitude="12" longitude="124" accuracy="20" />,
  );

  const secondRadius = Number(
    screen.getByTestId("location-accuracy-circle").getAttribute("r"),
  );

  expect(secondRadius).toBeGreaterThan(firstRadius);
});

test("coordinate edits update the displayed location", () => {
  const { rerender } = render(
    <OfflineLocationPreview latitude="12.1" longitude="124.1" accuracy="10" />,
  );

  rerender(
    <OfflineLocationPreview latitude="12.2" longitude="124.2" accuracy="" />,
  );

  expect(screen.getByText("12.200000")).toBeTruthy();

  expect(screen.getByText("124.200000")).toBeTruthy();

  expect(screen.queryByTestId("location-accuracy-circle")).toBeNull();
});

test("large accuracy values remain inside the preview", () => {
  render(
    <OfflineLocationPreview
      latitude="12"
      longitude="124"
      accuracy="999999.99"
    />,
  );

  const radius = Number(
    screen.getByTestId("location-accuracy-circle").getAttribute("r"),
  );

  expect(Number.isFinite(radius)).toBe(true);
  expect(radius).toBeLessThanOrEqual(80);
});

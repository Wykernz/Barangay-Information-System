// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, test } from "vitest";
import WorkspaceSettings from "./WorkspaceSettings";

afterEach(cleanup);
test("staff settings link to the existing PIN preparation and explicit upload flows", () => {
  render(
    <MemoryRouter>
      <WorkspaceSettings />
    </MemoryRouter>,
  );
  expect(
    screen
      .getByRole("link", { name: /Prepare or review/ })
      .getAttribute("href"),
  ).toBe("/field");
  expect(
    screen.getByRole("link", { name: "Open field map" }).getAttribute("href"),
  ).toBe("/field/map");
  expect(
    screen
      .getByRole("link", { name: "Review location synchronization" })
      .getAttribute("href"),
  ).toBe("/field/sync");
  expect(
    screen.getByText(/Signing out does not delete server records/),
  ).toBeTruthy();
  expect(
    screen.queryByRole("button", { name: /reset|Restore sample/i }),
  ).toBeNull();
});

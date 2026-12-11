// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import PwaStatus, { ApplicationStatus } from "./PwaStatus";
import { checkServer } from "./connection";

vi.mock("./connection", () => ({
  checkServer: vi.fn().mockResolvedValue("reachable"),
}));
vi.mock("./register", () => ({
  watchShell: () => ({ dispose: vi.fn(), check: vi.fn() }),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

test("dedicated field route has no floating global App control or second readiness poller", () => {
  const { container } = render(
    <MemoryRouter initialEntries={["/field/map"]}>
      <PwaStatus />
    </MemoryRouter>,
  );
  expect(container.childElementCount).toBe(0);
  expect(checkServer).not.toHaveBeenCalled();
});

test("field menu status uses current workspace reachability without polling", () => {
  render(<ApplicationStatus fieldConnection="unavailable" onCheck={vi.fn()} />);
  expect(screen.getByText("Server unavailable")).toBeTruthy();
  expect(checkServer).not.toHaveBeenCalled();
});

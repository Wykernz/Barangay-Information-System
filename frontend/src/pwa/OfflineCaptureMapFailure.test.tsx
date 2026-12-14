// @vitest-environment jsdom

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";

import { afterEach, describe, expect, it, vi } from "vitest";

import OfflineCaptureMap from "./OfflineCaptureMap";

const deferred = vi.hoisted(() => {
  let release!: () => void;

  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });

  return {
    pending,
    release,
  };
});

vi.mock("./OfflineGeographicMap", async () => {
  await deferred.pending;

  throw new Error("Synthetic geographic module loading failure");
});

afterEach(() => {
  cleanup();

  vi.restoreAllMocks();
});

describe("Offline geographic module failure", () => {
  it("preserves the coordinate preview during loading and after a module failure", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    const onPosition = vi.fn();

    const { unmount } = render(
      <OfflineCaptureMap
        latitude="12.071500"
        longitude="124.592200"
        accuracy="8.50"
        disabled={false}
        sessionIsCurrent={() => true}
        onPosition={onPosition}
      />,
    );

    expect(
      screen.getByRole("region", {
        name: "Offline location preview",
      }),
    ).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Open geographic map",
      }),
    );

    expect(screen.getByText("Opening local geographic map...")).toBeTruthy();

    expect(
      screen.getByRole("region", {
        name: "Offline location preview",
      }),
    ).toBeTruthy();

    await act(async () => {
      deferred.release();
    });

    const fallback = await screen.findByRole("region", {
      name: "Geographic map unavailable",
    });

    expect(fallback.textContent).toContain(
      "The geographic map could not be opened.",
    );

    expect(
      screen.getByRole("region", {
        name: "Offline location preview",
      }),
    ).toBeTruthy();

    expect(
      screen.queryByRole("region", {
        name: "Offline geographic map",
      }),
    ).toBeNull();

    expect(onPosition).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Close geographic map",
      }),
    );

    expect(
      screen.queryByRole("region", {
        name: "Geographic map unavailable",
      }),
    ).toBeNull();

    expect(
      screen.getByRole("region", {
        name: "Offline location preview",
      }),
    ).toBeTruthy();

    unmount();

    expect(
      screen.queryByRole("region", {
        name: "Offline location preview",
      }),
    ).toBeNull();

    consoleError.mockRestore();
  });
});

// @vitest-environment jsdom

import { afterEach, expect, test, vi } from "vitest";

import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";

import OfflineCaptureMap from "./OfflineCaptureMap";

import type { Position } from "../features/gis/api";

type MockGeographicMapProps = {
  latitude: string;
  longitude: string;
  accuracy: string;
  disabled?: boolean;
  onPosition: (position: Position) => void;
};

const state = vi.hoisted(() => ({
  mapProps: vi.fn(),
}));

vi.mock("./OfflineGeographicMap", () => ({
  default: (props: MockGeographicMapProps) => {
    state.mapProps(props);

    return (
      <section aria-label="Offline geographic map">
        <button
          type="button"
          onClick={() =>
            props.onPosition({
              latitude: 12.0715,
              longitude: 124.5922,
            })
          }
        >
          Select map position
        </button>

        <button
          type="button"
          onClick={() =>
            props.onPosition({
              latitude: 100,
              longitude: 200,
            })
          }
        >
          Select invalid position
        </button>
      </section>
    );
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderCaptureMap(
  overrides: Partial<React.ComponentProps<typeof OfflineCaptureMap>> = {},
) {
  const props = {
    latitude: "",
    longitude: "",
    accuracy: "",
    disabled: false,
    sessionIsCurrent: vi.fn(() => true),
    onPosition: vi.fn(),
    ...overrides,
  };

  const view = render(<OfflineCaptureMap {...props} />);

  return {
    ...view,
    props,
  };
}

function requestMapOpen() {
  fireEvent.click(
    screen.getByRole("button", {
      name: "Open geographic map",
    }),
  );
}

async function openMap() {
  requestMapOpen();

  return await screen.findByRole("region", {
    name: "Offline geographic map",
  });
}

function selectPosition() {
  fireEvent.click(
    screen.getByRole("button", {
      name: "Select map position",
    }),
  );
}

test("starts with the lightweight coordinate preview", () => {
  renderCaptureMap();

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

  expect(state.mapProps).not.toHaveBeenCalled();
});

test("opens the geographic map on explicit request", async () => {
  renderCaptureMap();

  const map = await openMap();

  expect(map).toBeTruthy();

  expect(
    screen
      .getByRole("button", {
        name: "Close geographic map",
      })
      .getAttribute("aria-expanded"),
  ).toBe("true");
});

test("closing the map retains the coordinate preview", async () => {
  renderCaptureMap({
    latitude: "12.071500",
    longitude: "124.592200",
    accuracy: "8.5",
  });

  await openMap();

  fireEvent.click(
    screen.getByRole("button", {
      name: "Close geographic map",
    }),
  );

  expect(
    screen.queryByRole("region", {
      name: "Offline geographic map",
    }),
  ).toBeNull();

  const preview = within(
    screen.getByRole("region", {
      name: "Offline location preview",
    }),
  );

  expect(preview.getByText("12.071500")).toBeTruthy();

  expect(preview.getByText("±8.5 m")).toBeTruthy();
});

test("passes current coordinates and accuracy to the map", async () => {
  renderCaptureMap({
    latitude: "12.071500",
    longitude: "124.592200",
    accuracy: "8.5",
  });

  await openMap();

  expect(state.mapProps).toHaveBeenLastCalledWith(
    expect.objectContaining({
      latitude: "12.071500",
      longitude: "124.592200",
      accuracy: "8.5",
      disabled: false,
    }),
  );
});

test("returns a valid selected map position", async () => {
  const { props } = renderCaptureMap();

  await openMap();

  expect(props.onPosition).not.toHaveBeenCalled();

  selectPosition();

  expect(props.onPosition).toHaveBeenCalledOnce();

  expect(props.onPosition).toHaveBeenCalledWith({
    latitude: 12.0715,
    longitude: 124.5922,
  });
});

test("rejects an invalid selected map position", async () => {
  const { props } = renderCaptureMap();

  await openMap();

  fireEvent.click(
    screen.getByRole("button", {
      name: "Select invalid position",
    }),
  );

  expect(props.onPosition).not.toHaveBeenCalled();
});

test("prevents opening the map while capture is disabled", () => {
  renderCaptureMap({
    disabled: true,
  });

  const button = screen.getByRole("button", {
    name: "Open geographic map",
  }) as HTMLButtonElement;

  expect(button.disabled).toBe(true);

  fireEvent.click(button);

  expect(state.mapProps).not.toHaveBeenCalled();

  expect(
    screen.queryByRole("region", {
      name: "Loading geographic map",
    }),
  ).toBeNull();
});

test("prevents map selection during encrypted submission", async () => {
  const view = renderCaptureMap();

  await openMap();

  view.rerender(<OfflineCaptureMap {...view.props} disabled={true} />);

  expect(state.mapProps).toHaveBeenLastCalledWith(
    expect.objectContaining({
      disabled: true,
    }),
  );

  selectPosition();

  expect(view.props.onPosition).not.toHaveBeenCalled();
});

test("prevents map selection after session invalidation", async () => {
  const sessionIsCurrent = vi.fn(() => true);

  const { props } = renderCaptureMap({
    sessionIsCurrent,
  });

  await openMap();

  sessionIsCurrent.mockReturnValue(false);

  selectPosition();

  expect(props.onPosition).not.toHaveBeenCalled();
});

test("prevents opening the map for an invalid session", () => {
  renderCaptureMap({
    sessionIsCurrent: () => false,
  });

  requestMapOpen();

  expect(state.mapProps).not.toHaveBeenCalled();

  expect(
    screen.queryByRole("region", {
      name: "Loading geographic map",
    }),
  ).toBeNull();

  expect(
    screen.queryByRole("region", {
      name: "Offline geographic map",
    }),
  ).toBeNull();
});

test("updates the open map when coordinates change", async () => {
  const view = renderCaptureMap();

  await openMap();

  view.rerender(
    <OfflineCaptureMap
      {...view.props}
      latitude="12.072000"
      longitude="124.593000"
      accuracy="15"
    />,
  );

  expect(state.mapProps).toHaveBeenLastCalledWith(
    expect.objectContaining({
      latitude: "12.072000",
      longitude: "124.593000",
      accuracy: "15",
    }),
  );
});

test("removing the capture component removes both previews", async () => {
  const view = renderCaptureMap();

  await openMap();

  view.unmount();

  expect(
    screen.queryByRole("region", {
      name: "Offline geographic map",
    }),
  ).toBeNull();

  expect(
    screen.queryByRole("region", {
      name: "Offline location preview",
    }),
  ).toBeNull();
});

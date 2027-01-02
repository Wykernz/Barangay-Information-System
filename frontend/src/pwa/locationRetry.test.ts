import { AxiosError } from "axios";
import { expect, test, vi } from "vitest";
import { RateLimitError } from "../rateLimit";
import { prepareLocationCommand } from "./locationCommand";
import { retryLocationUpload } from "./locationRetry";

const command = prepareLocationCommand({
  operationId: "00000000-0000-4000-8000-000000000001",
  housingUnit: "00000000-0000-4000-8000-000000000002",
  expectedLocation: "00000000-0000-4000-8000-000000000003",
  longitude: 124.1,
  latitude: 12.3,
  source: "Synthetic field point",
  collectionMethod: "Staff coordinate entry",
  accuracy: "5",
  queuedAt: "2026-12-05T00:00:00Z",
});

function httpError(status: number): AxiosError {
  return new AxiosError(
    "Synthetic server error",
    "ERR_BAD_RESPONSE",
    undefined,
    undefined,
    {
      status,
      data: {},
      statusText: "Synthetic",
      headers: {},
      config: { headers: {} } as never,
    },
  );
}

test("readiness and transport retries retain one command and stop after success", async () => {
  const ready = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
  const authorize = vi.fn().mockResolvedValue(undefined);
  const send = vi
    .fn()
    .mockRejectedValueOnce(new AxiosError("offline"))
    .mockResolvedValue({});
  const pause = vi.fn().mockResolvedValue(undefined);
  const result = await retryLocationUpload(command, {
    signal: new AbortController().signal,
    ready,
    authorize,
    send,
    pause,
  });
  expect(result).toBe(3);
  expect(ready).toHaveBeenCalledTimes(3);
  expect(authorize).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenCalledTimes(2);
  expect(
    send.mock.calls.map(([item]) => [
      item.operation_id,
      item.expected_location,
    ]),
  ).toEqual([
    [command.operation_id, command.expected_location],
    [command.operation_id, command.expected_location],
  ]);
  expect(pause.mock.calls.map(([ms]) => ms)).toEqual([1000, 2000]);
});

test("409, permission denial and an aborted foreground run never retry", async () => {
  for (const status of [409, 403]) {
    const send = vi.fn().mockRejectedValue(httpError(status));
    await expect(
      retryLocationUpload(command, {
        signal: new AbortController().signal,
        ready: async () => true,
        authorize: async () => {},
        send,
        pause: async () => {},
      }),
    ).rejects.toMatchObject({ response: { status } });
    expect(send).toHaveBeenCalledTimes(1);
  }
  const controller = new AbortController();
  const send = vi.fn().mockRejectedValue(new AxiosError("offline"));
  await expect(
    retryLocationUpload(command, {
      signal: controller.signal,
      ready: async () => true,
      authorize: async () => {},
      send,
      pause: async () => controller.abort(),
    }),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(send).toHaveBeenCalledTimes(1);
});

test("three unavailable readiness checks never submit a location", async () => {
  const send = vi.fn();
  await expect(
    retryLocationUpload(command, {
      signal: new AbortController().signal,
      ready: async () => false,
      authorize: async () => {},
      send,
      pause: async () => {},
    }),
  ).rejects.toThrow(/database is unavailable/);
  expect(send).not.toHaveBeenCalled();
});

test("429 during readiness, authorization, or upload stops immediately without pausing or retrying", async () => {
  const pause = vi.fn().mockResolvedValue(undefined);
  const sendOnReady429 = vi.fn();
  await expect(
    retryLocationUpload(command, {
      signal: new AbortController().signal,
      ready: async () => {
        throw new RateLimitError(15);
      },
      authorize: async () => {},
      send: sendOnReady429,
      pause,
    }),
  ).rejects.toBeInstanceOf(RateLimitError);
  expect(sendOnReady429).not.toHaveBeenCalled();
  expect(pause).not.toHaveBeenCalled();

  const sendOnAuth429 = vi.fn();
  await expect(
    retryLocationUpload(command, {
      signal: new AbortController().signal,
      ready: async () => true,
      authorize: async () => {
        throw httpError(429);
      },
      send: sendOnAuth429,
      pause,
    }),
  ).rejects.toMatchObject({ response: { status: 429 } });
  expect(sendOnAuth429).not.toHaveBeenCalled();
  expect(pause).not.toHaveBeenCalled();

  const send429 = vi.fn().mockRejectedValue(httpError(429));
  await expect(
    retryLocationUpload(command, {
      signal: new AbortController().signal,
      ready: async () => true,
      authorize: async () => {},
      send: send429,
      pause,
    }),
  ).rejects.toMatchObject({ response: { status: 429 } });
  expect(send429).toHaveBeenCalledTimes(1);
  expect(pause).not.toHaveBeenCalled();
});

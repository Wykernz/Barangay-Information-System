import axios, { type InternalAxiosRequestConfig } from "axios";
import { reconcileOfflineOwner } from "./pwa/offlineVault";
import { announceLifecycleChange, watchLifecycleChange } from "./pwa/lifecycle";

// Same-origin requests let Django enforce session cookies and CSRF protection.
export const api = axios.create({
  baseURL: "/api/v1/",
  timeout: 15000,
  xsrfCookieName: "csrftoken",
  xsrfHeaderName: "X-CSRFToken",
});

const pendingRequests = new Set<AbortController>();
const requestCleanup = new WeakMap<InternalAxiosRequestConfig, () => void>();

export function cancelStaffRequests(): void {
  for (const controller of pendingRequests) controller.abort();
  pendingRequests.clear();
}

if (typeof window !== "undefined")
  watchLifecycleChange("session", cancelStaffRequests);

api.interceptors.request.use(
  (config) => {
    const controller = new AbortController();
    const original = config.signal;
    const abort = () => controller.abort();
    if (original?.aborted) abort();
    else original?.addEventListener?.("abort", abort, { once: true });
    pendingRequests.add(controller);
    requestCleanup.set(config, () => {
      pendingRequests.delete(controller);
      original?.removeEventListener?.("abort", abort);
    });
    config.signal = controller.signal;
    return config;
  },
  undefined,
  { synchronous: true },
);

function finishRequest(config?: InternalAxiosRequestConfig) {
  if (!config) return;
  requestCleanup.get(config)?.();
  requestCleanup.delete(config);
}

api.interceptors.response.use(
  (response) => {
    finishRequest(response.config);
    return response;
  },
  (error: unknown) => {
    if (axios.isAxiosError(error)) finishRequest(error.config);
    // A domain 403 can mean missing permission. Recheck identity only for 401;
    // session endpoint failures are already handled by getSession.
    if (
      axios.isAxiosError(error) &&
      error.response?.status === 401 &&
      !error.config?.url?.includes("session/") &&
      !error.config?.url?.includes("auth/")
    ) {
      announceLifecycleChange("session");
    }
    return Promise.reject(error);
  },
);

export type StaffSession = {
  username: string;
  managed: boolean;
  display_name: string;
  health_only: boolean;
  role: string | null;
  authorization_revision: string | null;
  password_change_required: boolean;
};

export class SessionContractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SessionContractError";
  }
}

export function validateStaffSession(value: unknown): StaffSession {
  if (!value || typeof value !== "object")
    throw new SessionContractError("Invalid staff session.");
  const session = value as StaffSession;
  const roles = [
    "system_admin",
    "barangay_admin",
    "barangay_staff",
    "health_worker",
  ];
  const revision = session.authorization_revision;
  if (
    typeof session.username !== "string" ||
    !session.username ||
    typeof session.display_name !== "string" ||
    typeof session.managed !== "boolean" ||
    typeof session.health_only !== "boolean" ||
    typeof session.password_change_required !== "boolean" ||
    (session.managed
      ? session.health_only ||
        (session.role !== null && !roles.includes(session.role ?? "")) ||
        typeof revision !== "string" ||
        !/^[1-9][0-9]{0,18}$/.test(revision) ||
        revision.trim() !== revision ||
        BigInt(revision) > 9223372036854775807n
      : session.role !== null ||
        revision !== null ||
        session.password_change_required)
  )
    throw new SessionContractError("Invalid staff session.");
  return session;
}

let sessionRequest = 0;
let sessionController: AbortController | undefined;

export async function getSession(
  signal?: AbortSignal,
): Promise<StaffSession | null> {
  const request = ++sessionRequest;
  sessionController?.abort();
  const controller = new AbortController();
  sessionController = controller;
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) controller.abort();
  const current = () => {
    controller.signal.throwIfAborted();
    if (request !== sessionRequest)
      throw new DOMException("Superseded session", "AbortError");
  };
  try {
    const data = (
      await api.get<unknown>("session/", { signal: controller.signal })
    ).data;
    current();
    const session = validateStaffSession(data);
    await reconcileOfflineOwner(
      session.managed || session.health_only || session.password_change_required
        ? null
        : session.username,
      controller.signal,
    );
    current();
    return session;
  } catch (error) {
    current();
    if (error instanceof SessionContractError) {
      cancelStaffRequests();
      await reconcileOfflineOwner(null, controller.signal);
      throw error;
    }
    if (
      axios.isAxiosError(error) &&
      [401, 403].includes(error.response?.status ?? 0)
    ) {
      await reconcileOfflineOwner(null, controller.signal);
      // Only authentication failures should send the user to the login screen.
      return null;
    }
    throw error;
  } finally {
    signal?.removeEventListener("abort", abort);
  }
}

export async function signIn(username: string, password: string) {
  // Obtain Django's CSRF cookie before posting credentials.
  await api.get("auth/csrf/");
  await api.post("auth/login/", { username, password });
  announceLifecycleChange("session");
}

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import axios from "axios";
import { api } from "../../api";
import { announceLifecycleChange } from "../../pwa/lifecycle";
import "./administrator-mfa.css";

type Props = { logout: () => void; logoutError?: string };

export default function PasswordChange({ logout, logoutError }: Props) {
  const client = useQueryClient();
  const form = useRef<HTMLFormElement>(null);
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const clear = () => {
      pending.current?.abort();
      pending.current = null;
      form.current?.reset();
      setBusy(false);
    };
    window.addEventListener("offline", clear);
    return () => {
      window.removeEventListener("offline", clear);
      pending.current?.abort();
    };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || !navigator.onLine) return;
    const data = new FormData(event.currentTarget);
    const current_password = String(data.get("current_password"));
    const new_password = String(data.get("new_password"));
    const confirmation = String(data.get("confirmation"));
    if (new_password !== confirmation) {
      setError("Passwords do not match.");
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    try {
      await api.get("auth/csrf/", { signal: controller.signal });
      controller.signal.throwIfAborted();
      await api.post(
        "auth/password-change/",
        {
          current_password,
          new_password,
          confirmation,
        },
        { signal: controller.signal },
      );
      controller.signal.throwIfAborted();
      form.current?.reset();
      client.removeQueries({ predicate: (q) => q.queryKey[0] !== "session" });
      await client.invalidateQueries({ queryKey: ["session"] });
      announceLifecycleChange("session");
    } catch (failure) {
      if (controller.signal.aborted) return;
      const detail: unknown = axios.isAxiosError(failure)
        ? failure.response?.data?.detail
        : null;
      setError(
        typeof detail === "string"
          ? detail
          : Array.isArray(detail) && detail.every((v) => typeof v === "string")
            ? detail.join(" ")
            : "Password change failed. Check your current password, connection and password requirements.",
      );
      form.current?.reset();
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <main className="bims-mfa">
      <section
        className="bims-mfa-panel"
        aria-labelledby="password-change-title"
      >
        <h1 id="password-change-title">Change your temporary password</h1>
        <p>
          Choose a personal password before opening your workspace. Expired
          temporary passwords require administrator reissue.
        </p>
        <p id="password-help">
          Use at least 12 characters. Avoid common passwords, numbers alone and
          personal account details.
        </p>
        <form ref={form} onSubmit={submit} aria-describedby="password-help">
          <label htmlFor="current-password">Current password</label>
          <input
            id="current-password"
            name="current_password"
            type="password"
            autoComplete="current-password"
            maxLength={1024}
            required
            disabled={busy}
          />
          <label htmlFor="new-password">New password</label>
          <input
            id="new-password"
            name="new_password"
            type="password"
            autoComplete="new-password"
            minLength={12}
            maxLength={1024}
            required
            disabled={busy}
          />
          <label htmlFor="confirm-password">Confirm new password</label>
          <input
            id="confirm-password"
            name="confirmation"
            type="password"
            autoComplete="new-password"
            minLength={12}
            maxLength={1024}
            required
            disabled={busy}
          />
          {error && <p role="alert">{error}</p>}
          <button className="bims-mfa-primary" disabled={busy}>
            {busy ? "Changing password..." : "Change password"}
          </button>
        </form>
        {logoutError && <p role="alert">{logoutError}</p>}
        <button
          type="button"
          onClick={() => {
            pending.current?.abort();
            form.current?.reset();
            logout();
          }}
        >
          Sign out
        </button>
      </section>
    </main>
  );
}

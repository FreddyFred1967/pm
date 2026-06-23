"use client";

import { FormEvent, useEffect, useState } from "react";
import { KanbanBoard } from "@/components/KanbanBoard";
import { LogoutIcon } from "@/components/icons";
import {
  clearToken,
  getStoredToken,
  login,
  logout,
  register,
  storeToken,
  verifySession,
} from "@/lib/auth";

type AuthMode = "login" | "register";

export const AuthShell = () => {
  const [isChecking, setIsChecking] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [mode, setMode] = useState<AuthMode>("login");
  const [username, setUsername] = useState("user");
  const [password, setPassword] = useState("password");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    const checkExistingSession = async () => {
      const token = getStoredToken();
      if (!token) {
        setIsChecking(false);
        return;
      }

      const valid = await verifySession(token);
      if (!valid) {
        clearToken();
        setIsChecking(false);
        return;
      }

      setAccessToken(token);
      setIsAuthenticated(true);
      setIsChecking(false);
    };

    void checkExistingSession();
  }, []);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setIsSubmitting(true);

    try {
      const result =
        mode === "register"
          ? await register(username.trim(), password)
          : await login(username.trim(), password);
      storeToken(result.access_token);
      setAccessToken(result.access_token);
      setIsAuthenticated(true);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong. Please try again."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const toggleMode = () => {
    setError("");
    setMode((current) => (current === "login" ? "register" : "login"));
  };

  const handleLogout = async () => {
    const token = getStoredToken();
    if (token) {
      await logout(token);
    }
    clearToken();
    if (typeof window !== "undefined") {
      window.location.reload();
    }
  };

  if (isChecking) {
    return (
      <main className="mx-auto flex min-h-screen max-w-[520px] items-center px-6">
        <p className="text-sm text-[var(--gray-text)]">Checking session...</p>
      </main>
    );
  }

  if (!isAuthenticated) {
    return (
      <main className="mx-auto flex min-h-screen max-w-[520px] items-center px-6">
        <section className="w-full rounded-3xl border border-[var(--stroke)] bg-white p-8 shadow-[var(--shadow)]">
          <p className="text-xs font-semibold uppercase tracking-[0.25em] text-[var(--gray-text)]">
            {mode === "register" ? "Create Account" : "Sign In Required"}
          </p>
          <h1 className="mt-3 font-display text-3xl font-semibold text-[var(--navy-dark)]">
            {mode === "register" ? "Join Kanban Studio" : "Kanban Studio Login"}
          </h1>
          <p className="mt-3 text-sm text-[var(--gray-text)]">
            {mode === "register"
              ? "Pick a username and password to get your own boards."
              : "Sign in to your account to continue."}
          </p>

          <form className="mt-6 space-y-4" onSubmit={handleSubmit}>
            <label className="block text-sm font-medium text-[var(--navy-dark)]">
              Username
              <input
                className="mt-2 w-full rounded-xl border border-[var(--stroke)] px-3 py-2 text-sm outline-none focus:border-[var(--primary-blue)]"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                autoComplete="username"
              />
            </label>

            <label className="block text-sm font-medium text-[var(--navy-dark)]">
              Password
              <input
                className="mt-2 w-full rounded-xl border border-[var(--stroke)] px-3 py-2 text-sm outline-none focus:border-[var(--primary-blue)]"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="current-password"
              />
            </label>

            {error ? (
              <p className="text-sm text-red-600" role="alert">
                {error}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full rounded-xl bg-[var(--secondary-purple)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
            >
              {isSubmitting
                ? "Please wait..."
                : mode === "register"
                  ? "Create Account"
                  : "Sign In"}
            </button>
          </form>

          <p className="mt-5 text-center text-sm text-[var(--gray-text)]">
            {mode === "register"
              ? "Already have an account?"
              : "Need an account?"}{" "}
            <button
              type="button"
              onClick={toggleMode}
              className="font-semibold text-[var(--primary-blue)] hover:underline"
            >
              {mode === "register" ? "Sign in" : "Create one"}
            </button>
          </p>
        </section>
      </main>
    );
  }

  return (
    <>
      <div className="fixed right-6 top-6 z-50">
        <button
          type="button"
          onClick={handleLogout}
          className="flex items-center gap-2 rounded-xl border border-[var(--stroke)] bg-white px-4 py-2 text-sm font-semibold text-[var(--navy-dark)] shadow-[var(--shadow)] transition hover:text-[var(--secondary-purple)]"
        >
          <LogoutIcon />
          Log Out
        </button>
      </div>
      {accessToken ? <KanbanBoard accessToken={accessToken} /> : null}
    </>
  );
};
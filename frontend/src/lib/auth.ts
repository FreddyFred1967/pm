export const AUTH_TOKEN_KEY = "pm_auth_token";

export const getStoredToken = () => {
  if (typeof window === "undefined") {
    return null;
  }
  return window.localStorage.getItem(AUTH_TOKEN_KEY);
};

export const storeToken = (token: string) => {
  if (typeof window === "undefined") {
    return;
  }
  window.localStorage.setItem(AUTH_TOKEN_KEY, token);
};

export const clearToken = () => {
  if (typeof window === "undefined") {
    return;
  }
  window.localStorage.removeItem(AUTH_TOKEN_KEY);
};

type LoginResult = {
  access_token: string;
  token_type: string;
  username: string;
};

const parseAuthError = async (response: Response, fallback: string) => {
  try {
    const body = (await response.json()) as { detail?: unknown };
    if (typeof body.detail === "string" && body.detail.length > 0) {
      return body.detail;
    }
  } catch {
    // Ignore parse failures and use the fallback message.
  }
  return fallback;
};

export const login = async (
  username: string,
  password: string
): Promise<LoginResult> => {
  const response = await fetch("/api/auth/login", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ username, password }),
  });

  if (!response.ok) {
    throw new Error(
      await parseAuthError(response, "Invalid username or password.")
    );
  }

  return (await response.json()) as LoginResult;
};

export const register = async (
  username: string,
  password: string
): Promise<LoginResult> => {
  const response = await fetch("/api/auth/register", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ username, password }),
  });

  if (!response.ok) {
    throw new Error(
      await parseAuthError(response, "Could not create the account.")
    );
  }

  return (await response.json()) as LoginResult;
};

export const logout = async (token: string): Promise<void> => {
  try {
    await fetch("/api/auth/logout", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    // Best-effort: the local token is cleared regardless of network result.
  }
};

export const verifySession = async (token: string): Promise<boolean> => {
  const response = await fetch("/api/auth/session", {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  return response.ok;
};
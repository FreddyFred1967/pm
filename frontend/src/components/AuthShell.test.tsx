import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AuthShell } from "@/components/AuthShell";

vi.mock("@/components/KanbanBoard", () => ({
  KanbanBoard: () => <h1>Kanban Studio</h1>,
}));

const jsonResponse = (body: unknown, ok = true) =>
  Promise.resolve({
    ok,
    json: async () => body,
  } as Response);

describe("AuthShell", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("shows login error when credentials are invalid", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false } as Response);
    vi.stubGlobal("fetch", fetchMock);

    render(<AuthShell />);

    await userEvent.click(
      await screen.findByRole("button", { name: /sign in/i })
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Invalid username or password."
    );
  });

  it("logs in and renders board heading", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ access_token: "token123", token_type: "bearer" })
      );
    vi.stubGlobal("fetch", fetchMock);

    render(<AuthShell />);

    await userEvent.click(
      await screen.findByRole("button", { name: /sign in/i })
    );

    expect(await screen.findByRole("heading", { name: /kanban studio/i })).toBeInTheDocument();
    expect(window.localStorage.getItem("pm_auth_token")).toBe("token123");
  });

  it("switches to registration and creates an account", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          access_token: "new-token",
          token_type: "bearer",
          username: "newuser",
        })
      );
    vi.stubGlobal("fetch", fetchMock);

    render(<AuthShell />);

    await userEvent.click(
      await screen.findByRole("button", { name: /create one/i })
    );
    expect(
      screen.getByRole("heading", { name: /join kanban studio/i })
    ).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: /create account/i })
    );

    expect(fetchMock.mock.calls[0][0]).toBe("/api/auth/register");
    expect(window.localStorage.getItem("pm_auth_token")).toBe("new-token");
  });

  it("shows a server error message when registration fails", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: false,
      json: async () => ({ detail: "Username already taken" }),
    } as Response);
    vi.stubGlobal("fetch", fetchMock);

    render(<AuthShell />);

    await userEvent.click(
      await screen.findByRole("button", { name: /create one/i })
    );
    await userEvent.click(
      screen.getByRole("button", { name: /create account/i })
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Username already taken"
    );
  });
});
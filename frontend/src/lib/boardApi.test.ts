import {
  addColumn,
  createBoard,
  createCard,
  deleteBoard,
  deleteCard,
  deleteColumn,
  fetchBoard,
  fetchBoards,
  moveCard,
  renameBoard,
  renameColumn,
  submitAIBoardPrompt,
  updateCard,
} from "@/lib/boardApi";

const boardFixture = {
  columns: [{ id: "col-1", title: "Backlog", cardIds: ["card-1"] }],
  cards: {
    "card-1": { id: "card-1", title: "Test", details: "Details" },
  },
};

describe("boardApi", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it("fetches board with stored bearer token", async () => {
    window.localStorage.setItem("pm_auth_token", "abc123");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => boardFixture,
    } as Response);
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchBoard();

    expect(result.columns).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/board",
      expect.objectContaining({ method: "GET" })
    );
    const options = fetchMock.mock.calls[0][1] as RequestInit;
    const headers = new Headers(options.headers);
    expect(headers.get("Authorization")).toBe("Bearer abc123");
  });

  it("throws parsed backend detail on failed request", async () => {
    window.localStorage.setItem("pm_auth_token", "abc123");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ detail: "Column title is required" }),
    } as Response);
    vi.stubGlobal("fetch", fetchMock);

    await expect(renameColumn("col-1", "")).rejects.toThrow(
      "Column title is required"
    );
  });

  it("uses explicit token over local storage", async () => {
    window.localStorage.setItem("pm_auth_token", "stale-token");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => boardFixture,
    } as Response);
    vi.stubGlobal("fetch", fetchMock);

    await createCard("col-1", "New", "Card", "fresh-token");

    const options = fetchMock.mock.calls[0][1] as RequestInit;
    const headers = new Headers(options.headers);
    expect(headers.get("Authorization")).toBe("Bearer fresh-token");
  });

  it("sends expected payloads for mutation endpoints", async () => {
    window.localStorage.setItem("pm_auth_token", "abc123");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => boardFixture,
    } as Response);
    vi.stubGlobal("fetch", fetchMock);

    await deleteCard("card-1");
    await moveCard("card-1", "col-2", 0);

    expect(fetchMock.mock.calls[0][0]).toBe("/api/board/cards");
    expect(fetchMock.mock.calls[1][0]).toBe("/api/board/cards/move");

    const deleteOptions = fetchMock.mock.calls[0][1] as RequestInit;
    expect(deleteOptions.method).toBe("DELETE");
    expect(deleteOptions.body).toBe(JSON.stringify({ card_id: "card-1" }));

    const moveOptions = fetchMock.mock.calls[1][1] as RequestInit;
    expect(moveOptions.method).toBe("POST");
    expect(moveOptions.body).toBe(
      JSON.stringify({
        card_id: "card-1",
        target_column_id: "col-2",
        target_index: 0,
      })
    );
  });

  it("fetches a specific board by id and lists boards", async () => {
    window.localStorage.setItem("pm_auth_token", "abc123");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => boardFixture } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ boards: [{ id: "board-1", name: "Primary Board" }] }),
      } as Response);
    vi.stubGlobal("fetch", fetchMock);

    await fetchBoard("board-7");
    const boards = await fetchBoards();

    expect(fetchMock.mock.calls[0][0]).toBe("/api/board?board_id=board-7");
    expect(fetchMock.mock.calls[1][0]).toBe("/api/boards");
    expect(boards).toEqual([{ id: "board-1", name: "Primary Board" }]);
  });

  it("creates, renames, and deletes boards", async () => {
    window.localStorage.setItem("pm_auth_token", "abc123");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ id: "board-2", name: "Marketing" }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ id: "board-2", name: "Growth" }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ boards: [{ id: "board-1", name: "Primary Board" }] }),
      } as Response);
    vi.stubGlobal("fetch", fetchMock);

    const created = await createBoard("Marketing");
    const renamed = await renameBoard("board-2", "Growth");
    const remaining = await deleteBoard("board-2");

    expect(created).toEqual({ id: "board-2", name: "Marketing" });
    expect(renamed).toEqual({ id: "board-2", name: "Growth" });
    expect(remaining).toEqual([{ id: "board-1", name: "Primary Board" }]);

    expect(fetchMock.mock.calls[0][1].method).toBe("POST");
    expect(fetchMock.mock.calls[0][1].body).toBe(
      JSON.stringify({ name: "Marketing" })
    );
    expect(fetchMock.mock.calls[1][1].method).toBe("PATCH");
    expect(fetchMock.mock.calls[2][1].method).toBe("DELETE");
    expect(fetchMock.mock.calls[2][1].body).toBe(
      JSON.stringify({ board_id: "board-2" })
    );
  });

  it("includes board_id in mutations only when provided", async () => {
    window.localStorage.setItem("pm_auth_token", "abc123");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => boardFixture,
    } as Response);
    vi.stubGlobal("fetch", fetchMock);

    await createCard("col-1", "New", "Card", undefined, "board-3");

    const options = fetchMock.mock.calls[0][1] as RequestInit;
    expect(options.body).toBe(
      JSON.stringify({
        column_id: "col-1",
        title: "New",
        details: "Card",
        board_id: "board-3",
      })
    );
  });

  it("updates a card with only the provided fields", async () => {
    window.localStorage.setItem("pm_auth_token", "abc123");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => boardFixture,
    } as Response);
    vi.stubGlobal("fetch", fetchMock);

    await updateCard(
      "card-1",
      { priority: "high", labels: ["urgent"], dueDate: "2026-07-01" },
      undefined,
      "board-1"
    );

    const options = fetchMock.mock.calls[0][1] as RequestInit;
    expect(options.method).toBe("PATCH");
    expect(options.body).toBe(
      JSON.stringify({
        card_id: "card-1",
        priority: "high",
        due_date: "2026-07-01",
        labels: ["urgent"],
        board_id: "board-1",
      })
    );
  });

  it("adds and deletes columns", async () => {
    window.localStorage.setItem("pm_auth_token", "abc123");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => boardFixture,
    } as Response);
    vi.stubGlobal("fetch", fetchMock);

    await addColumn("Blocked", undefined, "board-1");
    await deleteColumn("col-9", undefined, "board-1");

    expect(fetchMock.mock.calls[0][0]).toBe("/api/board/columns");
    expect(fetchMock.mock.calls[0][1].method).toBe("POST");
    expect(fetchMock.mock.calls[0][1].body).toBe(
      JSON.stringify({ title: "Blocked", board_id: "board-1" })
    );
    expect(fetchMock.mock.calls[1][1].method).toBe("DELETE");
    expect(fetchMock.mock.calls[1][1].body).toBe(
      JSON.stringify({ column_id: "col-9", board_id: "board-1" })
    );
  });

  it("submits AI prompt and returns assistant message with board", async () => {
    window.localStorage.setItem("pm_auth_token", "abc123");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        assistant_message: "Added card",
        operations: [{ type: "create_card" }],
        board: boardFixture,
        model: "openai/gpt-oss-120b",
      }),
    } as Response);
    vi.stubGlobal("fetch", fetchMock);

    const result = await submitAIBoardPrompt("Add release card");

    expect(result.assistant_message).toBe("Added card");
    expect(result.board.columns).toHaveLength(1);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/ai/board-ops");

    const options = fetchMock.mock.calls[0][1] as RequestInit;
    expect(options.method).toBe("POST");
    expect(options.body).toBe(JSON.stringify({ message: "Add release card" }));
  });
});

import { getStoredToken } from "@/lib/auth";
import type { BoardData, BoardSummary, CardUpdate } from "@/lib/kanban";

type JsonLike = Record<string, unknown>;

export type AIBoardOperation = {
  type: "create_card" | "update_card" | "move_card" | "delete_card" | "rename_column";
  column_id?: string;
  card_id?: string;
  title?: string;
  details?: string;
  target_column_id?: string;
  target_index?: number;
  new_title?: string;
};

export type AIBoardOpsResult = {
  assistant_message: string;
  operations: AIBoardOperation[];
  board: BoardData;
  model: string;
};

const parseErrorMessage = async (response: Response) => {
  try {
    const body = (await response.json()) as JsonLike;
    if (typeof body.detail === "string" && body.detail.length > 0) {
      return body.detail;
    }
  } catch {
    // Ignore parse failures and use a generic fallback message.
  }
  return `Request failed with status ${response.status}`;
};

const authHeaders = (token: string, initHeaders?: HeadersInit) => {
  const headers = new Headers(initHeaders ?? {});
  headers.set("Authorization", `Bearer ${token}`);
  return headers;
};

const resolveToken = (token?: string) => {
  const resolved = token ?? getStoredToken();
  if (!resolved) {
    throw new Error("You are not authenticated. Please sign in again.");
  }
  return resolved;
};

const requestBoard = async (
  path: string,
  init: RequestInit,
  token?: string
): Promise<BoardData> => {
  const authToken = resolveToken(token);
  const response = await fetch(path, {
    ...init,
    headers: authHeaders(authToken, init.headers),
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }

  return (await response.json()) as BoardData;
};

export const fetchBoard = (boardId?: string, token?: string) => {
  const path = boardId
    ? `/api/board?board_id=${encodeURIComponent(boardId)}`
    : "/api/board";
  return requestBoard(path, { method: "GET" }, token);
};

const requestJson = async <T>(
  path: string,
  init: RequestInit,
  token?: string
): Promise<T> => {
  const authToken = resolveToken(token);
  const response = await fetch(path, {
    ...init,
    headers: authHeaders(authToken, init.headers),
  });
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  return (await response.json()) as T;
};

export const fetchBoards = (token?: string) =>
  requestJson<{ boards: BoardSummary[] }>(
    "/api/boards",
    { method: "GET" },
    token
  ).then((body) => body.boards);

export const createBoard = (name: string, token?: string) =>
  requestJson<BoardSummary>(
    "/api/boards",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    },
    token
  );

export const renameBoard = (boardId: string, name: string, token?: string) =>
  requestJson<BoardSummary>(
    "/api/boards/rename",
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ board_id: boardId, name }),
    },
    token
  );

export const deleteBoard = (boardId: string, token?: string) =>
  requestJson<{ boards: BoardSummary[] }>(
    "/api/boards",
    {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ board_id: boardId }),
    },
    token
  ).then((body) => body.boards);

// Include board_id only when a specific board is targeted so single-board
// callers keep producing the original (board-less) request bodies.
const withBoard = (body: JsonLike, boardId?: string): JsonLike =>
  boardId ? { ...body, board_id: boardId } : body;

export const renameColumn = (
  columnId: string,
  title: string,
  token?: string,
  boardId?: string
) =>
  requestBoard(
    "/api/board/columns/rename",
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(withBoard({ column_id: columnId, title }, boardId)),
    },
    token
  );

export const addColumn = (title: string, token?: string, boardId?: string) =>
  requestBoard(
    "/api/board/columns",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(withBoard({ title }, boardId)),
    },
    token
  );

export const deleteColumn = (
  columnId: string,
  token?: string,
  boardId?: string
) =>
  requestBoard(
    "/api/board/columns",
    {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(withBoard({ column_id: columnId }, boardId)),
    },
    token
  );

export const createCard = (
  columnId: string,
  title: string,
  details: string,
  token?: string,
  boardId?: string
) =>
  requestBoard(
    "/api/board/cards",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        withBoard({ column_id: columnId, title, details }, boardId)
      ),
    },
    token
  );

export const updateCard = (
  cardId: string,
  update: CardUpdate,
  token?: string,
  boardId?: string
) => {
  const body: JsonLike = { card_id: cardId };
  if (update.title !== undefined) body.title = update.title;
  if (update.details !== undefined) body.details = update.details;
  if (update.priority !== undefined) body.priority = update.priority;
  if (update.dueDate !== undefined) body.due_date = update.dueDate;
  if (update.assignee !== undefined) body.assignee = update.assignee;
  if (update.labels !== undefined) body.labels = update.labels;

  return requestBoard(
    "/api/board/cards",
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(withBoard(body, boardId)),
    },
    token
  );
};

export const deleteCard = (cardId: string, token?: string, boardId?: string) =>
  requestBoard(
    "/api/board/cards",
    {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(withBoard({ card_id: cardId }, boardId)),
    },
    token
  );

export const moveCard = (
  cardId: string,
  targetColumnId: string,
  targetIndex: number,
  token?: string,
  boardId?: string
) =>
  requestBoard(
    "/api/board/cards/move",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        withBoard(
          {
            card_id: cardId,
            target_column_id: targetColumnId,
            target_index: targetIndex,
          },
          boardId
        )
      ),
    },
    token
  );

export const submitAIBoardPrompt = async (
  message: string,
  token?: string,
  boardId?: string
): Promise<AIBoardOpsResult> => {
  const authToken = resolveToken(token);
  const response = await fetch("/api/ai/board-ops", {
    method: "POST",
    headers: authHeaders(authToken, { "Content-Type": "application/json" }),
    body: JSON.stringify(withBoard({ message }, boardId)),
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }

  return (await response.json()) as AIBoardOpsResult;
};

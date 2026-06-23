import os
import secrets
import logging
import json

import httpx
from fastapi import FastAPI, Header, HTTPException, Request, status
from fastapi.responses import HTMLResponse, Response
from pydantic import BaseModel

from app.ai_service import (
    AIServiceMissingKeyError,
    AIServiceResponseError,
    AIServiceTimeoutError,
    AIServiceUpstreamError,
    OpenRouterService,
)
from app.ai_board_ops import parse_structured_ai_response
from app.kanban_store import KanbanStore

NEXT_BASE_URL = os.getenv("NEXT_BASE_URL", "http://127.0.0.1:3000").rstrip("/")
DB_PATH = os.getenv("KANBAN_DB_PATH", "/app/backend/data/kanban.db")
AUTH_USERNAME = "user"
AUTH_PASSWORD = "password"
MIN_USERNAME_LENGTH = 3
MIN_PASSWORD_LENGTH = 6
# MVP constraint: sessions live only in this process. A restart invalidates all
# existing sessions, and running uvicorn with more than one worker would break
# auth because each worker would hold a different token map. Keep it single
# worker; move sessions to a shared store if this ever needs to scale.
ACCESS_TOKEN = secrets.token_urlsafe(32)
# Maps an opaque bearer token to the authenticated username. The default user's
# token is pre-seeded so it is usable immediately (and tests reuse it).
session_tokens: dict[str, str] = {ACCESS_TOKEN: AUTH_USERNAME}

app = FastAPI(title="Project Management MVP API")
store = KanbanStore(DB_PATH)
ai_service = OpenRouterService()
logger = logging.getLogger(__name__)
chat_history_by_user: dict[str, list[dict[str, str]]] = {}

# Keep only the most recent turns so prompt size, latency, and memory stay
# bounded over a long session (each turn is one user + one assistant message).
MAX_HISTORY_MESSAGES = 20

AI_BOARD_SYSTEM_PROMPT = """
You are an assistant that manages a kanban board.
Always return valid JSON with this exact shape:
{
    "assistant_message": "string",
    "operations": [
        {
            "type": "create_card | update_card | move_card | delete_card | rename_column",
            "column_id": "string optional",
            "card_id": "string optional",
            "title": "string optional",
            "details": "string optional",
            "target_column_id": "string optional",
            "target_index": "integer optional",
            "new_title": "string optional"
        }
    ]
}

Include only the keys relevant to each operation type:
- create_card: column_id, title, details. Do NOT include card_id; the system assigns the id.
- update_card: card_id, and title and/or details.
- move_card: card_id, target_column_id, target_index (target_index optional).
- delete_card: card_id.
- rename_column: column_id, new_title.

Rules:
- assistant_message is always required and must be concise.
- operations may be omitted or empty when no board changes are needed.
- Use exact ids from the provided board JSON (for example col-1, card-2). Do not invent ids.
- Return JSON only, with no markdown and no code fences.
""".strip()


class LoginRequest(BaseModel):
    username: str
    password: str


class RegisterRequest(BaseModel):
    username: str
    password: str


class RenameColumnRequest(BaseModel):
    column_id: str
    title: str
    board_id: str | None = None


class AddColumnRequest(BaseModel):
    title: str
    board_id: str | None = None


class DeleteColumnRequest(BaseModel):
    column_id: str
    board_id: str | None = None


class CreateCardRequest(BaseModel):
    column_id: str
    title: str
    details: str = ""
    board_id: str | None = None


class UpdateCardRequest(BaseModel):
    card_id: str
    title: str | None = None
    details: str | None = None
    priority: str | None = None
    due_date: str | None = None
    assignee: str | None = None
    labels: list[str] | None = None
    board_id: str | None = None


class DeleteCardRequest(BaseModel):
    card_id: str
    board_id: str | None = None


class MoveCardRequest(BaseModel):
    card_id: str
    target_column_id: str
    target_index: int | None = None
    board_id: str | None = None


class AIPromptRequest(BaseModel):
    prompt: str


class AIBoardOperationsRequest(BaseModel):
    message: str
    board_id: str | None = None


class CreateBoardRequest(BaseModel):
    name: str


class RenameBoardRequest(BaseModel):
    board_id: str
    name: str


class DeleteBoardRequest(BaseModel):
    board_id: str


def _authenticate(authorization: str | None) -> str:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid authorization header",
        )
    token = authorization.removeprefix("Bearer ").strip()
    username = session_tokens.get(token)
    if username is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid token",
        )
    return username


@app.on_event("startup")
async def on_startup() -> None:
    store.bootstrap()


@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/hello")
async def hello() -> dict[str, str]:
    return {"message": "hello world", "service": "fastapi"}


def _issue_token(username: str) -> str:
    token = secrets.token_urlsafe(32)
    session_tokens[token] = username
    return token


@app.post("/api/auth/register", status_code=status.HTTP_201_CREATED)
async def register(payload: RegisterRequest) -> dict[str, str]:
    username = payload.username.strip()
    password = payload.password
    if len(username) < MIN_USERNAME_LENGTH:
        raise HTTPException(
            status_code=400,
            detail=f"Username must be at least {MIN_USERNAME_LENGTH} characters",
        )
    if len(password) < MIN_PASSWORD_LENGTH:
        raise HTTPException(
            status_code=400,
            detail=f"Password must be at least {MIN_PASSWORD_LENGTH} characters",
        )
    try:
        store.create_user(username, password)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    token = _issue_token(username)
    return {"access_token": token, "token_type": "bearer", "username": username}


@app.post("/api/auth/login")
async def login(payload: LoginRequest) -> dict[str, str]:
    username = payload.username.strip()
    # The default user predates stored credentials; accept it directly so the
    # seeded account always works even on a pre-existing database.
    is_default = username == AUTH_USERNAME and payload.password == AUTH_PASSWORD
    if not is_default and not store.verify_credentials(username, payload.password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid credentials",
        )
    token = _issue_token(username)
    return {"access_token": token, "token_type": "bearer", "username": username}


@app.post("/api/auth/logout")
async def logout(authorization: str | None = Header(default=None)) -> dict[str, str]:
    _authenticate(authorization)
    token = authorization.removeprefix("Bearer ").strip()
    # Never drop the pre-seeded default token; it is shared infrastructure.
    if token != ACCESS_TOKEN:
        session_tokens.pop(token, None)
    return {"status": "logged_out"}


@app.get("/api/auth/session")
async def session(authorization: str | None = Header(default=None)) -> dict[str, str]:
    username = _authenticate(authorization)
    return {"status": "authenticated", "username": username}


@app.get("/api/boards")
async def list_boards(authorization: str | None = Header(default=None)) -> dict:
    username = _authenticate(authorization)
    return {"boards": store.list_boards(username)}


@app.post("/api/boards", status_code=status.HTTP_201_CREATED)
async def create_board(
    payload: CreateBoardRequest,
    authorization: str | None = Header(default=None),
) -> dict:
    username = _authenticate(authorization)
    try:
        return store.create_board(username, payload.name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.patch("/api/boards/rename")
async def rename_board(
    payload: RenameBoardRequest,
    authorization: str | None = Header(default=None),
) -> dict:
    username = _authenticate(authorization)
    try:
        return store.rename_board(username, payload.board_id, payload.name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.delete("/api/boards")
async def delete_board(
    payload: DeleteBoardRequest,
    authorization: str | None = Header(default=None),
) -> dict:
    username = _authenticate(authorization)
    try:
        return {"boards": store.delete_board(username, payload.board_id)}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/board")
async def get_board(
    board_id: str | None = None,
    authorization: str | None = Header(default=None),
) -> dict:
    username = _authenticate(authorization)
    try:
        return store.get_board(username, board_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.patch("/api/board/columns/rename")
async def rename_column(
    payload: RenameColumnRequest,
    authorization: str | None = Header(default=None),
) -> dict:
    username = _authenticate(authorization)
    if not payload.title.strip():
        raise HTTPException(status_code=400, detail="Column title is required")
    try:
        return store.rename_column(
            username, payload.column_id, payload.title.strip(), payload.board_id
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/board/columns")
async def add_column(
    payload: AddColumnRequest,
    authorization: str | None = Header(default=None),
) -> dict:
    username = _authenticate(authorization)
    if not payload.title.strip():
        raise HTTPException(status_code=400, detail="Column title is required")
    try:
        return store.add_column(username, payload.title.strip(), payload.board_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.delete("/api/board/columns")
async def delete_column(
    payload: DeleteColumnRequest,
    authorization: str | None = Header(default=None),
) -> dict:
    username = _authenticate(authorization)
    try:
        return store.delete_column(username, payload.column_id, payload.board_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/board/cards")
async def create_card(
    payload: CreateCardRequest,
    authorization: str | None = Header(default=None),
) -> dict:
    username = _authenticate(authorization)
    if not payload.title.strip():
        raise HTTPException(status_code=400, detail="Card title is required")
    try:
        return store.create_card(
            username,
            payload.column_id,
            payload.title.strip(),
            payload.details.strip(),
            payload.board_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.patch("/api/board/cards")
async def update_card(
    payload: UpdateCardRequest,
    authorization: str | None = Header(default=None),
) -> dict:
    username = _authenticate(authorization)
    if all(
        value is None
        for value in (
            payload.title,
            payload.details,
            payload.priority,
            payload.due_date,
            payload.assignee,
            payload.labels,
        )
    ):
        raise HTTPException(status_code=400, detail="No fields to update")
    try:
        return store.update_card(
            username,
            payload.card_id,
            payload.title.strip() if payload.title is not None else None,
            payload.details.strip() if payload.details is not None else None,
            payload.board_id,
            priority=payload.priority,
            due_date=payload.due_date,
            assignee=payload.assignee,
            labels=payload.labels,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.delete("/api/board/cards")
async def delete_card(
    payload: DeleteCardRequest,
    authorization: str | None = Header(default=None),
) -> dict:
    username = _authenticate(authorization)
    try:
        return store.delete_card(username, payload.card_id, payload.board_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/board/cards/move")
async def move_card(
    payload: MoveCardRequest,
    authorization: str | None = Header(default=None),
) -> dict:
    username = _authenticate(authorization)
    if payload.target_index is not None and payload.target_index < 0:
        raise HTTPException(status_code=400, detail="target_index cannot be negative")
    try:
        return store.move_card(
            username,
            payload.card_id,
            payload.target_column_id,
            payload.target_index,
            payload.board_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/ai/prompt")
async def ai_prompt(
    payload: AIPromptRequest,
    authorization: str | None = Header(default=None),
) -> dict[str, str]:
    _authenticate(authorization)
    prompt_text = payload.prompt.strip()
    if not prompt_text:
        raise HTTPException(status_code=400, detail="Prompt is required")

    logger.info("OpenRouter prompt request received (prompt_length=%d)", len(prompt_text))

    try:
        output = await ai_service.prompt(prompt_text)
    except AIServiceMissingKeyError as exc:
        logger.warning("OpenRouter request rejected: missing API key")
        raise HTTPException(
            status_code=503,
            detail="AI service is not configured",
        ) from exc
    except AIServiceTimeoutError as exc:
        logger.warning("OpenRouter request timed out")
        raise HTTPException(
            status_code=504,
            detail="AI service timed out",
        ) from exc
    except AIServiceUpstreamError as exc:
        logger.warning("OpenRouter upstream error: %s", str(exc))
        raise HTTPException(
            status_code=502,
            detail="AI service request failed",
        ) from exc
    except AIServiceResponseError as exc:
        logger.warning("OpenRouter invalid response: %s", str(exc))
        raise HTTPException(
            status_code=502,
            detail="AI service returned invalid response",
        ) from exc

    return {"output": output, "model": ai_service.model}


def _get_chat_history(username: str) -> list[dict[str, str]]:
    return chat_history_by_user.setdefault(username, [])


def _compose_ai_board_messages(
    board: dict,
    user_message: str,
    session_history: list[dict[str, str]],
) -> list[dict[str, str]]:
    messages: list[dict[str, str]] = [
        {"role": "system", "content": AI_BOARD_SYSTEM_PROMPT},
        {
            "role": "user",
            "content": "Current board JSON:\n" + json.dumps(board),
        },
    ]
    messages.extend(session_history[-MAX_HISTORY_MESSAGES:])
    messages.append({"role": "user", "content": user_message})
    return messages


@app.post("/api/ai/board-ops")
async def ai_board_ops(
    payload: AIBoardOperationsRequest,
    authorization: str | None = Header(default=None),
) -> dict:
    username = _authenticate(authorization)

    user_message = payload.message.strip()
    if not user_message:
        raise HTTPException(status_code=400, detail="Message is required")

    try:
        board = store.get_board(username, payload.board_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    session_history = _get_chat_history(username)
    ai_messages = _compose_ai_board_messages(board, user_message, session_history)

    logger.info(
        "AI board operation request received (message_length=%d, history_entries=%d)",
        len(user_message),
        len(session_history),
    )

    try:
        parsed_payload = await ai_service.prompt_messages_for_json(ai_messages)
        structured = parse_structured_ai_response(parsed_payload)
    except AIServiceMissingKeyError as exc:
        logger.warning("OpenRouter request rejected: missing API key")
        raise HTTPException(status_code=503, detail="AI service is not configured") from exc
    except AIServiceTimeoutError as exc:
        logger.warning("OpenRouter request timed out")
        raise HTTPException(status_code=504, detail="AI service timed out") from exc
    except AIServiceUpstreamError as exc:
        logger.warning("OpenRouter upstream error: %s", str(exc))
        raise HTTPException(status_code=502, detail="AI service request failed") from exc
    except (AIServiceResponseError, ValueError) as exc:
        logger.warning("OpenRouter structured response error: %s", str(exc))
        raise HTTPException(
            status_code=502,
            detail="AI service returned invalid structured response",
        ) from exc

    try:
        updated_board = store.apply_ai_operations(
            username, structured.operations, payload.board_id
        )
    except ValueError as exc:
        logger.warning("AI operations rejected: %s", str(exc))
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    session_history.append({"role": "user", "content": user_message})
    session_history.append(
        {"role": "assistant", "content": structured.assistant_message.strip()}
    )
    # Bound stored history so a long-running process does not grow unbounded.
    del session_history[:-MAX_HISTORY_MESSAGES]

    return {
        "assistant_message": structured.assistant_message.strip(),
        "operations": [operation.model_dump() for operation in structured.operations],
        "board": updated_board,
        "model": ai_service.model,
    }


@app.get("/demo", response_class=HTMLResponse)
async def demo_page() -> str:
    return """
<!doctype html>
<html lang=\"en\">
  <head>
    <meta charset=\"utf-8\" />
    <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\" />
    <title>PM MVP Demo</title>
    <style>
      body { font-family: Arial, sans-serif; margin: 2rem; line-height: 1.4; }
      h1 { margin-bottom: 0.5rem; }
      pre { background: #f4f4f4; padding: 1rem; border-radius: 8px; }
      button { padding: 0.5rem 0.75rem; cursor: pointer; }
    </style>
  </head>
  <body>
    <h1>Hello World</h1>
    <p>This page verifies FastAPI is running inside Docker.</p>
    <button id=\"call-api\" type=\"button\">Call /api/hello</button>
    <pre id=\"result\">Click the button to fetch API data.</pre>
    <script>
      const button = document.getElementById(\"call-api\");
      const result = document.getElementById(\"result\");
      button.addEventListener(\"click\", async () => {
        result.textContent = \"Loading...\";
        try {
          const response = await fetch(\"/api/hello\");
          const body = await response.json();
          result.textContent = JSON.stringify(body, null, 2);
        } catch (error) {
          result.textContent = String(error);
        }
      });
    </script>
  </body>
</html>
"""


async def _proxy_to_next(request: Request, path: str) -> Response:
    target_url = f"{NEXT_BASE_URL}/{path.lstrip('/')}"
    query = request.url.query
    if query:
        target_url = f"{target_url}?{query}"

    headers = dict(request.headers)
    headers.pop("host", None)
    body = await request.body()

    async with httpx.AsyncClient(follow_redirects=False, timeout=60.0) as client:
        upstream = await client.request(
            method=request.method,
            url=target_url,
            headers=headers,
            content=body,
        )

    excluded_headers = {
        "connection",
        "keep-alive",
        "proxy-authenticate",
        "proxy-authorization",
        "te",
        "trailer",
        "transfer-encoding",
        "upgrade",
        "content-encoding",
        "content-length",
    }
    passthrough_headers = {
        key: value
        for key, value in upstream.headers.items()
        if key.lower() not in excluded_headers
    }

    return Response(
        content=upstream.content,
        status_code=upstream.status_code,
        headers=passthrough_headers,
        media_type=upstream.headers.get("content-type"),
    )


@app.api_route(
    "/",
    methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"],
)
async def proxy_root(request: Request) -> Response:
    return await _proxy_to_next(request, "")


@app.api_route(
    "/{full_path:path}",
    methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"],
)
async def proxy_next(full_path: str, request: Request) -> Response:
    if full_path.startswith("api/"):
        raise HTTPException(status_code=404, detail="Not found")
    return await _proxy_to_next(request, full_path)

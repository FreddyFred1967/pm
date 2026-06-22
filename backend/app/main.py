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
# MVP constraint: the token lives only in this process. A restart invalidates
# all existing sessions, and running uvicorn with more than one worker would
# break auth because each worker would mint a different token. Keep it single
# worker; persist a shared secret if this ever needs to scale.
ACCESS_TOKEN = secrets.token_urlsafe(32)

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

Rules:
- assistant_message is always required and must be concise.
- operations may be omitted or empty when no board changes are needed.
- Use exact board ids from the provided board JSON (for example col-1, card-2).
- Do not include any keys that are not in the schema.
- Return JSON only, with no markdown and no code fences.
""".strip()


class LoginRequest(BaseModel):
    username: str
    password: str


class RenameColumnRequest(BaseModel):
    column_id: str
    title: str


class CreateCardRequest(BaseModel):
    column_id: str
    title: str
    details: str = ""


class UpdateCardRequest(BaseModel):
    card_id: str
    title: str | None = None
    details: str | None = None


class DeleteCardRequest(BaseModel):
    card_id: str


class MoveCardRequest(BaseModel):
    card_id: str
    target_column_id: str
    target_index: int | None = None


class AIPromptRequest(BaseModel):
    prompt: str


class AIBoardOperationsRequest(BaseModel):
    message: str


def _validate_bearer_token(authorization: str | None) -> None:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid authorization header",
        )
    token = authorization.removeprefix("Bearer ").strip()
    if token != ACCESS_TOKEN:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid token",
        )


@app.on_event("startup")
async def on_startup() -> None:
    store.bootstrap()


@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/hello")
async def hello() -> dict[str, str]:
    return {"message": "hello world", "service": "fastapi"}


@app.post("/api/auth/login")
async def login(payload: LoginRequest) -> dict[str, str]:
    if payload.username != AUTH_USERNAME or payload.password != AUTH_PASSWORD:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid credentials",
        )
    return {"access_token": ACCESS_TOKEN, "token_type": "bearer"}


@app.get("/api/auth/session")
async def session(authorization: str | None = Header(default=None)) -> dict[str, str]:
    _validate_bearer_token(authorization)
    return {"status": "authenticated"}


@app.get("/api/board")
async def get_board(authorization: str | None = Header(default=None)) -> dict:
    _validate_bearer_token(authorization)
    return store.get_board(AUTH_USERNAME)


@app.patch("/api/board/columns/rename")
async def rename_column(
    payload: RenameColumnRequest,
    authorization: str | None = Header(default=None),
) -> dict:
    _validate_bearer_token(authorization)
    if not payload.title.strip():
        raise HTTPException(status_code=400, detail="Column title is required")
    try:
        return store.rename_column(AUTH_USERNAME, payload.column_id, payload.title.strip())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/board/cards")
async def create_card(
    payload: CreateCardRequest,
    authorization: str | None = Header(default=None),
) -> dict:
    _validate_bearer_token(authorization)
    if not payload.title.strip():
        raise HTTPException(status_code=400, detail="Card title is required")
    try:
        return store.create_card(
            AUTH_USERNAME,
            payload.column_id,
            payload.title.strip(),
            payload.details.strip(),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.patch("/api/board/cards")
async def update_card(
    payload: UpdateCardRequest,
    authorization: str | None = Header(default=None),
) -> dict:
    _validate_bearer_token(authorization)
    if payload.title is None and payload.details is None:
        raise HTTPException(status_code=400, detail="No fields to update")
    try:
        return store.update_card(
            AUTH_USERNAME,
            payload.card_id,
            payload.title.strip() if payload.title is not None else None,
            payload.details.strip() if payload.details is not None else None,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.delete("/api/board/cards")
async def delete_card(
    payload: DeleteCardRequest,
    authorization: str | None = Header(default=None),
) -> dict:
    _validate_bearer_token(authorization)
    try:
        return store.delete_card(AUTH_USERNAME, payload.card_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/board/cards/move")
async def move_card(
    payload: MoveCardRequest,
    authorization: str | None = Header(default=None),
) -> dict:
    _validate_bearer_token(authorization)
    if payload.target_index is not None and payload.target_index < 0:
        raise HTTPException(status_code=400, detail="target_index cannot be negative")
    try:
        return store.move_card(
            AUTH_USERNAME,
            payload.card_id,
            payload.target_column_id,
            payload.target_index,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/ai/prompt")
async def ai_prompt(
    payload: AIPromptRequest,
    authorization: str | None = Header(default=None),
) -> dict[str, str]:
    _validate_bearer_token(authorization)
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
    _validate_bearer_token(authorization)

    user_message = payload.message.strip()
    if not user_message:
        raise HTTPException(status_code=400, detail="Message is required")

    board = store.get_board(AUTH_USERNAME)
    session_history = _get_chat_history(AUTH_USERNAME)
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
        updated_board = store.apply_ai_operations(AUTH_USERNAME, structured.operations)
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

# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

A Kanban-style Project Management MVP. A Next.js frontend is served statically by a FastAPI backend, which also exposes a REST API and proxies non-API routes to the Next.js runtime. Everything runs in a single Docker container. AI features use OpenRouter (`openai/gpt-oss-120b`).

Auth is hardcoded (`user` / `password`). One board per user. Local SQLite database.

## Commands

### Run the app (Docker)

```powershell
# Windows
.\scripts\start.ps1

# Mac/Linux
./scripts/start.sh
```

App is available at `http://localhost:8000`. Stop with `.\scripts\stop.ps1` / `./scripts/stop.sh`.

### Frontend (`/frontend`)

```bash
npm run dev          # dev server on :3000
npm run build        # production build
npm run lint         # ESLint
npm run test:unit    # vitest (single run)
npm run test:unit:watch  # vitest watch mode
npm run test:e2e     # Playwright (requires app running on :3000)
npm run test:all     # unit + e2e
```

### Backend (`/backend`)

```bash
uv run pytest        # run all backend tests
uv run uvicorn app.main:app --reload  # run FastAPI dev server on :8000
```

## Architecture

### Request Flow

```
Browser → FastAPI :8000
  /api/*       → handled by FastAPI (auth, board ops, AI)
  /demo        → static verification page served by FastAPI
  everything else → reverse-proxied to the Next.js runtime on :3000
```

FastAPI does not serve static files — it always reverse-proxies non-API routes to a running `next start` process (see `_proxy_to_next` in `main.py`). The container runs both processes together via `scripts/run-container.sh`, which starts Next.js first, waits for it, then starts uvicorn. This means **the frontend must be running for any page to load**, even in production.

Note `proxy_next` rejects `api/*` paths with 404, so FastAPI's own `/api/*` handlers are the only API surface; unmatched API routes never reach Next.js.

### Backend (`backend/app/`)

| File | Role |
|---|---|
| `main.py` | FastAPI entrypoint: auth, board API, AI endpoints, proxy to Next.js |
| `kanban_store.py` | SQLite persistence; writes a board snapshot to `board_snapshots` after every mutation (history) |
| `ai_service.py` | OpenRouter HTTP client |
| `ai_board_ops.py` | Pydantic models for structured AI operations |

Database: SQLite at `/app/backend/data/kanban.db` (created on first run, override with `KANBAN_DB_PATH`). Schema: users, boards, columns, cards, board_snapshots.

State that is **not** persisted and resets on every backend restart:
- The auth token — a single `ACCESS_TOKEN` is generated in-memory at startup; restarting invalidates all existing sessions.
- AI chat history — kept in the in-memory `chat_history_by_user` dict, keyed by username.

All board operations are scoped to the single hardcoded `AUTH_USERNAME` (`user`), even though the schema supports multiple users.

### Frontend (`frontend/src/`)

| Path | Role |
|---|---|
| `app/` | Next.js pages (layout + single page) |
| `components/` | KanbanBoard, KanbanColumn, KanbanCard, NewCardForm, AISidebar, AuthShell |
| `lib/boardApi.ts` | All API calls to the backend |
| `lib/kanban.ts` | Client-side board state management |
| `lib/auth.ts` | Token storage and auth helpers |

Drag-and-drop uses `dnd-kit`. Styling uses Tailwind CSS 4.

### Environment

`OPENROUTER_API_KEY` is in `.env` at the project root (read by Docker Compose). The backend also reads `FASTAPI_HOST`, `FASTAPI_PORT`, and `NEXT_BASE_URL`.

## Coding Standards

- Keep it simple. No over-engineering, no unnecessary defensive programming, no extra features.
- No emojis, ever.
- When hitting an issue, identify the root cause with evidence before attempting a fix — do not guess.
- Use latest library versions and idiomatic approaches.

## Color Scheme

- `#ecad0a` — accent yellow (highlights)
- `#209dd7` — blue primary (links, key sections)
- `#753991` — purple secondary (submit buttons, important actions)
- `#032147` — dark navy (main headings)
- `#888888` — gray (labels, supporting text)

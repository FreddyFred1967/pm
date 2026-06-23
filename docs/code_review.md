# Code Review

Date: 2026-06-22
Scope: full repository (backend FastAPI + SQLite, frontend Next.js, Docker, tests)
Reviewer: automated review with verification (tests/lint executed)

> **Update 2026-06-22 (follow-up):** All High and Medium findings have been
> addressed. Each item below is annotated with a **Resolution**. Post-fix
> verification (from a clean state): backend `17 passed, 1 skipped`, frontend
> unit `13 passed`, `npm run lint` clean, and the real application DB is no
> longer touched by the test suite.

## Summary

The codebase is clean, readable, and well-factored for an MVP. The architecture (FastAPI reverse-proxying Next.js, structured AI operations validated with Pydantic, snapshot-on-mutate) is sound. However, verification surfaced two concrete defects that should be fixed before this is considered stable:

- `npm run lint` currently **fails** (1 error).
- `uv run pytest` **fails** on a fresh checkout once the shared test DB accumulates state, due to missing test isolation plus a latent position-renumbering bug.

Verified status at review time:
- Backend tests: `1 failed, 15 passed, 1 skipped` against the accumulated DB; `16 passed, 1 skipped` after wiping the DB.
- Frontend unit tests: `16 passed`.
- Frontend lint: `1 error`.

Findings are ordered by severity. Each has a concrete action.

---

## High

### H1. Tests share a persistent, real database (no isolation)

**Evidence.** There is no `conftest.py` and no test overrides `KANBAN_DB_PATH`. `KanbanStore` is instantiated at import time in `app/main.py:28` using the default `DB_PATH = "/app/backend/data/kanban.db"` (`app/main.py:22`), which on Windows resolves to `C:\app\backend\data\kanban.db`. That file had grown to 225 KB of accumulated state. The backend suite fails non-deterministically:

```
FAILED app/test_ai_board_ops.py::test_each_operation_type_mutates_board
sqlite3.IntegrityError: UNIQUE constraint failed: cards.column_id, cards.position
```

After deleting the DB file, the same suite passes `16 passed, 1 skipped`. So tests both (a) depend on and (b) pollute a long-lived database, and the same file is reused by the running app.

**Why it matters.** Test results are not reproducible; the suite rots as the file accumulates; running tests mutates whatever DB the app would use.

**Action.** Isolate the DB per test run:
- Add a `conftest.py` that sets `KANBAN_DB_PATH` to a `tmp_path` file (set the env var *before* `app.main` is imported), or refactor `main.py` to build the store lazily so a fixture can inject a temp path.
- Ensure each test (or session) starts from a fresh store.

**Resolution (done).** Added `backend/conftest.py` which points `KANBAN_DB_PATH` at a fresh temp directory at conftest import time (before test modules import `app.main`) and removes it via `atexit`. Verified: the suite passes and `C:\app\backend\data\kanban.db` is no longer created during tests.

### H2. Position renumbering can violate `UNIQUE(column_id, position)`

**Evidence.** The `cards` table declares `UNIQUE (column_id, position)` (`kanban_store.py:534`). Delete renumbers with a bare decrement:

```python
# kanban_store.py:380 (and 142, 384)
UPDATE cards SET position = position - 1 WHERE column_id = ? AND position > ?
```

This is the statement that raised the `IntegrityError` in H1. SQLite enforces `UNIQUE` per-statement, so when positions in a column are **not contiguous** (gaps left by earlier operations), decrementing a higher row onto an existing position collides. Notably, `move_card` already works around this with a `temp_offset = 1000000` two-step shuffle (`kanban_store.py:196-233`), but the same safeguard is **not** applied to (a) the source-column decrement inside move (`kanban_store.py:209-215`, `446-453`) or (b) delete's decrement. The logic is only correct while positions are perfectly gap-free.

On a fresh DB the failing sequence passes, which confirms this is triggered by accumulated/non-contiguous state rather than the inputs themselves — but the fragility is real and will resurface.

**Action.** Make renumbering robust to gaps. Options, simplest first:
- Drop the `UNIQUE(column_id, position)` constraint and rely on `ORDER BY position` for read ordering (positions become a sort hint, not an invariant). This is the least code and removes a whole class of transient-collision bugs.
- Or, renumber each affected column with a single gap-closing pass (e.g. `ROW_NUMBER()`-style reassignment) instead of relative `+/- 1` updates.
- Or, apply the existing `temp_offset` technique consistently to every position shift.

**Resolution (done).** Dropped the `UNIQUE(column_id, position)` constraint (position is now an ordering hint; reads still `ORDER BY position`). Added `test_position_renumbering.py`, a regression test that builds a column whose position order is inverted relative to row id and then deletes a card — this reproduces the transient collision and crashes (`IntegrityError`) when the old constraint is restored, and passes with it removed. Confirmed SQLite 3.50.4 checks uniqueness per-row within a single multi-row `UPDATE`, so this was a genuine production risk once moves left positions non-contiguous, not just a test artifact. Note: existing local DBs created before this change still carry the old constraint and should be recreated (delete the local `kanban.db`).

### H3. Lint is failing

**Evidence.** `npm run lint`:

```
src/components/KanbanColumn.tsx:28:5
> 28 |     setTitleDraft(column.title);   react-hooks/set-state-in-effect
✖ 1 problem (1 error, 0 warnings)
```

The effect at `KanbanColumn.tsx:27-29` syncs a prop into state, which the rule flags as a cascading-render antipattern.

**Action.** Remove the prop-to-state sync. Either derive the displayed title from `column.title` directly, or reset the local draft via a `key={column.title}` boundary, or move the reset into the blur/commit path. Then confirm `npm run lint` is clean (it should be part of CI / the definition of done).

**Resolution (done).** Replaced the effect with the React "adjust state during render" pattern (track the last synced title and reset the draft when the upstream title changes). `npm run lint` is now clean.

---

## Medium

### M1. Auth token and chat history live only in process memory

**Evidence.** A single token is generated once per process: `ACCESS_TOKEN = secrets.token_urlsafe(32)` (`main.py:25`), and chat history is a module-level dict `chat_history_by_user` (`main.py:31`).

**Consequences.**
- Every backend restart invalidates all existing browser sessions (the stored token no longer matches), forcing re-login. `test_chat_history_resets_when_session_restarts` documents this as intended, so it is a known MVP tradeoff — worth recording explicitly.
- The single shared token means running uvicorn with `--workers > 1` breaks auth outright (each worker mints a different token). Keep it single-worker, or move the token to shared/persistent storage if scaling.
- The token never expires.

**Action.** For the MVP, document the single-worker constraint near the token definition. If longevity matters, persist a server secret and issue signed/expiring tokens.

**Resolution (done, documented).** Added a comment at the `ACCESS_TOKEN` definition in `main.py` recording the restart/single-worker constraint. Behavior unchanged (intended MVP tradeoff).

### M2. AI chat history grows unbounded and is sent in full every request

**Evidence.** `_compose_ai_board_messages` (`main.py:281-295`) appends the entire `session_history` to every request, and `ai_board_ops` keeps appending to it (`main.py:344-347`) with no cap.

**Consequences.** Token cost and latency grow with every turn; a long session will eventually exceed the model context window and start failing. The dict also grows for the lifetime of the process.

**Action.** Cap the history sent to the model (e.g. last N turns) and/or summarize older turns. Optionally bound the stored history length.

**Resolution (done).** Added `MAX_HISTORY_MESSAGES = 20` in `main.py`. `_compose_ai_board_messages` now sends only the last N messages, and the stored per-user history is trimmed to the last N after each turn, bounding both prompt size and memory.

### M3. Single shared SQLite connection under async FastAPI

**Evidence.** One connection is created with `check_same_thread=False` and reused for all requests (`kanban_store.py:22`); each mutation wraps a `with self.conn` transaction. There is no WAL mode and no per-request connection.

**Consequences.** Fine for the single-user MVP, but concurrent writes share one global transaction scope and one connection, which invites `database is locked` errors and interleaving if concurrency increases.

**Action.** Acceptable for MVP; if concurrency grows, switch to a connection-per-request (or a small pool) and enable `PRAGMA journal_mode=WAL`.

**Resolution (done, documented).** Added a comment at the connection setup in `kanban_store.py` recording the constraint and the connection-per-request + WAL path for future scaling. Behavior unchanged (intended MVP tradeoff).

### M4. Dead code in `frontend/src/lib/kanban.ts`

**Evidence.** Grep across `src/` shows:
- `initialData` (`kanban.ts:18-72`): no imports anywhere — the board now loads from `/api/board`.
- `createId` (`kanban.ts:164-168`): no references — IDs come from the backend.
- `moveCard` (`kanban.ts:84-162`): referenced only by `kanban.test.ts`, never by a component (the board uses `moveCard as moveCardApi` from `boardApi.ts`). It is a ~80-line client-side reducer kept alive only by its own test.

**Action.** Delete `initialData`, `createId`, and the local `moveCard` reducer (and its test) unless there is a planned use. Keep only the `Card`/`Column`/`BoardData` types, which are widely imported. This removes ~140 lines of unused logic and a misleading second source of move semantics.

**Resolution (done).** `lib/kanban.ts` is now just the three type definitions; `initialData`, `createId`, `moveCard`, and the `isColumnId`/`findColumnId` helpers were removed, and `lib/kanban.test.ts` (which only exercised the removed reducer) was deleted. Frontend unit tests still pass (13 passed).

---

## Low / polish

### L1. Deprecated FastAPI startup hook
`@app.on_event("startup")` (`main.py:115`) emits a deprecation warning. Migrate to a `lifespan` handler.

### L2. BOM workaround for the API key
`os.getenv("﻿OPENROUTER_API_KEY", "")` (`ai_service.py:55`) papers over a `.env` file saved with a UTF-8 BOM. Fix the `.env` encoding (save as UTF-8 without BOM) and drop the workaround rather than carrying it forward.

### L3. Empty details silently replaced
`details or "No details yet."` (`kanban_store.py:88`, `333`) turns an explicitly-empty details string into placeholder text on create, while `update_card` preserves empties. Minor inconsistency; decide on one behavior.

### L4. Whole-board replacement on every drag
`handleDragEnd` (`KanbanBoard.tsx:90-123`) awaits a full server round-trip and replaces the entire board on each move, with no optimistic update. Acceptable for the MVP; revisit if the board feels laggy.

### L5. `boards.groupname` naming
The column effectively stores a board name (`kanban_store.py:498`, seeded `"Primary Board"`). `groupname` is a confusing label; consider `name`.

### L6. `main.py` mixes four concerns in one module (cohesion, not size)

`backend/app/main.py` is 457 lines. The line count alone is not a problem, and per the project's "keep it simple, never over-engineer" standard, splitting it into many small routers would be premature for the current MVP. The real observation is **cohesion**: one module currently holds four unrelated concerns:

- HTTP routing + auth (`_validate_bearer_token` and the route handlers)
- Request DTOs (the 7 Pydantic request models, `main.py:61-98`)
- AI orchestration glue (`AI_BOARD_SYSTEM_PROMPT` `main.py:33-58`, `_compose_ai_board_messages` `main.py:281-295`, `_get_chat_history` `main.py:277-278`)
- Reverse-proxy transport (`_proxy_to_next` + the two catch-all routes, `main.py:397-456`)

**Action.** Only if/when the API surface grows — not urgent today. The cleanest seam is the proxy: `_proxy_to_next` and its routes are ~60 lines of pure infrastructure with nothing kanban-specific, and would move to a `proxy.py` with zero ripple. The AI orchestration glue is the second-best candidate for its own module. Leave the request models and routes in place unless they keep multiplying.

---

## Things that are good (keep)

- Structured AI operations are validated with a discriminated Pydantic union and `extra="forbid"` (`ai_board_ops.py`), and `apply_ai_operations` runs all ops in one transaction so a bad op rolls the batch back — covered by `test_malformed_operation_payloads_are_rejected_and_rolled_back`.
- The AI service cleanly separates failure modes (missing key / timeout / upstream / parse) and maps them to correct HTTP statuses (`main.py:235-274`).
- `.env` is gitignored and is not copied into the image (env arrives via compose `env_file`), so the key is not baked into the build.
- Reasonable schema: foreign keys on, cascade deletes, helpful indexes, and a snapshot-on-mutate audit trail.

---

## Suggested order of work

1. H3 (lint) — fast, unblocks CI.
2. H1 + H2 together — add test isolation, then fix/relax position renumbering; re-run `uv run pytest` and confirm green from a clean checkout.
3. M2 (history cap) and M4 (dead code) — low-risk, high-clarity cleanups.
4. M1/M3 documented as MVP constraints; L-items as time permits.

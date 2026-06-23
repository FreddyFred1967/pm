# Project Management App - Improvement Roadmap

Goal: Evolve the single-user Kanban MVP into a comprehensive, responsive (down to
smartphone) project management application with multi-user management, multiple
boards per user, richer card features, and strong test coverage.

## Status legend
- [x] done
- [~] in progress
- [ ] not started

## Roadmap

### Phase 1 - Multi-user backend foundation
- [x] Password hashing (`security.py`, pbkdf2)
- [x] Real user records with hashed passwords + schema migration
- [x] Registration endpoint (`POST /api/auth/register`)
- [x] DB-backed login minting per-session tokens (multi-user concurrent sessions)
- [x] Logout endpoint invalidating the token
- [x] Per-user request authentication (token -> username)
- [x] Backend tests for user management

### Phase 2 - Multiple boards per user
- [x] Store: list/create/rename/delete boards (cannot delete last board)
- [x] API: `/api/boards` CRUD, board-scoped card/column ops via `board_id`
- [x] Keep `/api/board` working (default = first board) for backward compat
- [x] Backend tests for multi-board (`test_boards_api.py`)
- Board state now includes `id` (`board-N`) and `name`; mutations accept an
  optional `board_id`. AI chat history is still keyed per-user only (could be
  per-board later).

### Phase 3 - Frontend auth + board switching
- [x] Registration UI in AuthShell (login/register toggle, server logout)
- [x] Board switcher listing boards, create/rename/delete (`BoardSwitcher`)
- [x] Per-board fetch wired through boardApi + KanbanBoard state
- [x] Unit tests for board API, BoardSwitcher; updated KanbanBoard tests

### Phase 4 - Responsive design (down to smartphone)
- [x] Mobile-first board layout (snap-scroll 80vw columns, stacked header)
- [x] AI sidebar: sticky side panel on desktop, floating-button bottom-sheet
      drawer on small screens (no longer pushes the board off-screen)
- [x] Touch-friendly drag-and-drop: split MouseSensor (6px distance) and
      TouchSensor (200ms press-and-hold + 8px tolerance) so phone scroll
      gestures are not hijacked by drag
- [x] Responsive AI message-area height (clamp 200px..38vh..380px)
- Remaining device verification (real emulator/Playwright mobile viewport)
  rolls into Phase 6 e2e.

### Phase 5 - Richer PM features
- [x] Card fields: due date, priority, labels, assignee (backend + migration)
- [x] Card detail editing UI (`CardEditor` modal, edit button on cards)
- [x] Card metadata display (priority/labels/due/assignee on `KanbanCard`)
- [x] Add/delete columns from UI + API (`add_column`/`delete_column`,
      `AddColumnTile`, column delete button; rename already supported)
- [x] Client-side search box filtering cards by text/label/assignee/priority
- Column positions may have gaps after delete (intentional: reads order by
  position, new columns take MAX(position)+1, avoids UNIQUE position churn).
- Not done: column reordering (drag), per-board AI history, label/priority
  filter dropdowns (search box covers text search for now).

### Phase 6 - Test coverage hardening
- [ ] Frontend unit tests for new components
- [ ] Playwright e2e for register/login, board switching, card CRUD on mobile viewport
- [ ] Backend coverage for all new endpoints

## Notes for future iterations
- Existing tests reuse `ACCESS_TOKEN` from `app.main` as a pre-seeded session token
  for user `user`; keep that seeded so they stay green.
- Bootstrap seeds default user `user`/`password` (now hashed).
- Run backend tests: `cd backend && uv run pytest -q`
- Run frontend unit tests: `cd frontend && npm run test:unit`

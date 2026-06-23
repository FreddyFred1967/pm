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
- [ ] Registration UI in AuthShell
- [ ] Board switcher / sidebar listing boards, create/rename/delete
- [ ] Per-board fetch wired through boardApi + kanban state

### Phase 4 - Responsive design (down to smartphone)
- [ ] Mobile-first layout for board (horizontal scroll columns / stacked)
- [ ] Collapsible AI sidebar + nav on small screens
- [ ] Touch-friendly drag-and-drop and controls

### Phase 5 - Richer PM features
- [ ] Card fields: due date, priority, labels, assignee
- [ ] Card detail editing UI
- [ ] Add/rename/reorder/delete columns from UI
- [ ] Filtering / search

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

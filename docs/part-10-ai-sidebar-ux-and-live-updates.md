# Part 10 - AI Sidebar UX and Live Board Updates

## Objective

Add a high-quality AI chat sidebar that displays conversation and reflects AI-driven board updates immediately.

## Checklist

- [x] Implement sidebar layout integrated with current board page.
- [x] Add chat input, message history view, submit/loading/error states.
- [x] Call backend AI endpoint with user prompts.
- [x] Render assistant response text in chat panel.
- [x] When operations are returned, refresh or update board automatically.
- [x] Keep UI responsive on desktop and mobile breakpoints.

## Tests

- [x] vitest: sidebar state transitions (idle/loading/success/error).
- [x] vitest: operation result triggers board state refresh.
- [x] playwright: end-to-end chat message flow visible in sidebar.
- [x] playwright: AI-triggered board changes appear without manual reload.

## Success Criteria

- Sidebar chat is functional and visually integrated.
- AI text and board updates are both visible to the user in one flow.
- Core board interactions remain stable.

## Out of Scope

- Multi-user realtime chat sync.
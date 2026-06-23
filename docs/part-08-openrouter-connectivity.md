# Part 8 - OpenRouter Connectivity

## Objective

Add backend integration to call OpenRouter using model `openai/gpt-oss-120b` and prove connectivity.

## Checklist

- [x] Add backend AI service module with OpenRouter client logic.
- [x] Load `OPENROUTER_API_KEY` from environment.
- [x] Add minimal backend route or test hook to perform prompt call.
- [x] Implement timeout and error mapping for failed AI calls.
- [x] Add logs that are safe and do not leak secrets.

## Tests

- [x] pytest unit test for AI service with mocked OpenRouter response.
- [x] Integration smoke test (manual or scripted) for prompt `2+2` with valid API key.
- [x] Integration negative test verifies graceful behavior when key is missing.

## Success Criteria

- Backend can successfully call OpenRouter and return model output.
- Connectivity is proven with `2+2` test.

## Out of Scope

- Applying AI output to board state.
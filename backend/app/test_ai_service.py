import asyncio
import os

import httpx
import pytest
from fastapi.testclient import TestClient

from app.ai_service import OpenRouterService
from app.main import ACCESS_TOKEN, app


client = TestClient(app)


def _auth_headers() -> dict[str, str]:
    return {"Authorization": f"Bearer {ACCESS_TOKEN}"}


def test_openrouter_service_parses_mocked_response() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path.endswith("/chat/completions")
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "content": "4",
                        }
                    }
                ]
            },
        )

    service = OpenRouterService(
        api_key="test-key",
        transport=httpx.MockTransport(handler),
    )

    result = asyncio.run(service.prompt("2+2"))
    assert result == "4"


def test_ai_prompt_returns_503_when_key_is_missing(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)

    response = client.post(
        "/api/ai/prompt",
        json={"prompt": "2+2"},
        headers=_auth_headers(),
    )

    assert response.status_code == 503
    assert response.json()["detail"] == "AI service is not configured"


def test_openrouter_smoke_2_plus_2_when_key_present() -> None:
    api_key = os.getenv("OPENROUTER_API_KEY", "").strip()
    if not api_key:
        pytest.skip("OPENROUTER_API_KEY not configured; skipping smoke test")

    response = client.post(
        "/api/ai/prompt",
        json={"prompt": "2+2"},
        headers=_auth_headers(),
    )

    assert response.status_code == 200
    body = response.json()
    assert body["model"] == "openai/gpt-oss-120b"
    assert isinstance(body["output"], str)
    assert "4" in body["output"]

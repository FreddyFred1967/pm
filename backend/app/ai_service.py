import os
import json

import httpx

OPENROUTER_API_URL = "https://openrouter.ai/api/v1/chat/completions"
OPENROUTER_MODEL = "openai/gpt-oss-120b"
DEFAULT_TIMEOUT_SECONDS = 20.0


class AIServiceError(Exception):
    """Base exception for AI service failures."""


class AIServiceMissingKeyError(AIServiceError):
    """Raised when OPENROUTER_API_KEY is not configured."""


class AIServiceTimeoutError(AIServiceError):
    """Raised when the upstream call times out."""


class AIServiceUpstreamError(AIServiceError):
    """Raised when OpenRouter returns an error response."""


class AIServiceResponseError(AIServiceError):
    """Raised when the upstream response cannot be parsed."""


class OpenRouterService:
    def __init__(
        self,
        api_key: str | None = None,
        model: str = OPENROUTER_MODEL,
        timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS,
        api_url: str = OPENROUTER_API_URL,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self.api_key = api_key
        self.model = model
        self.timeout_seconds = timeout_seconds
        self.api_url = api_url
        self.transport = transport

    async def prompt(self, prompt_text: str) -> str:
        return await self.prompt_messages(
            [{"role": "user", "content": prompt_text}],
        )

    async def prompt_messages(self, messages: list[dict[str, str]]) -> str:
        api_key = (
            self.api_key
            or os.getenv("OPENROUTER_API_KEY")
            or os.getenv("\ufeffOPENROUTER_API_KEY", "")
        ).strip()
        if not api_key:
            raise AIServiceMissingKeyError("OPENROUTER_API_KEY is not configured")

        if not messages:
            raise AIServiceResponseError("OpenRouter request requires at least one message")

        payload = {
            "model": self.model,
            "messages": messages,
        }
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "HTTP-Referer": os.getenv("OPENROUTER_HTTP_REFERER", "http://localhost:8000"),
            "X-Title": os.getenv("OPENROUTER_APP_TITLE", "pm-mvp"),
        }

        try:
            async with httpx.AsyncClient(
                timeout=self.timeout_seconds,
                transport=self.transport,
            ) as client:
                response = await client.post(
                    self.api_url,
                    json=payload,
                    headers=headers,
                )
        except httpx.TimeoutException as exc:
            raise AIServiceTimeoutError("OpenRouter request timed out") from exc
        except httpx.HTTPError as exc:
            raise AIServiceUpstreamError("OpenRouter request failed") from exc

        if response.status_code >= 400:
            raise AIServiceUpstreamError(
                f"OpenRouter returned status {response.status_code}"
            )

        try:
            body = response.json()
        except ValueError as exc:
            raise AIServiceResponseError("OpenRouter returned invalid JSON") from exc

        message = self._extract_message_text(body)
        if not message:
            raise AIServiceResponseError("OpenRouter returned empty output")
        return message

    async def prompt_messages_for_json(self, messages: list[dict[str, str]]) -> dict:
        raw_text = await self.prompt_messages(messages)
        try:
            return json.loads(raw_text)
        except ValueError as exc:
            raise AIServiceResponseError("OpenRouter output was not valid JSON") from exc

    def _extract_message_text(self, body: dict) -> str:
        choices = body.get("choices")
        if not isinstance(choices, list) or not choices:
            raise AIServiceResponseError("OpenRouter response missing choices")

        first_choice = choices[0]
        if not isinstance(first_choice, dict):
            raise AIServiceResponseError("OpenRouter choice had invalid shape")

        message = first_choice.get("message")
        if not isinstance(message, dict):
            raise AIServiceResponseError("OpenRouter response missing message")

        content = message.get("content")
        if isinstance(content, str):
            return content.strip()

        if isinstance(content, list):
            text_chunks: list[str] = []
            for chunk in content:
                if isinstance(chunk, dict) and isinstance(chunk.get("text"), str):
                    text_chunks.append(chunk["text"])
            return "".join(text_chunks).strip()

        raise AIServiceResponseError("OpenRouter response missing content")

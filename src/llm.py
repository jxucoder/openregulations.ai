"""The only allowed inference route for public comment analysis."""
import os
import re
from typing import Any

import httpx
from anthropic import Anthropic

MODEL = "google/gemini-3.1-flash-lite"
BASE = "https://ai-gateway.vercel.sh"


class GatewayError(RuntimeError):
    """Safe for job status output. Never include a prompt or upstream error body."""


class RefusalError(GatewayError):
    pass


def redact(text, author=None):
    text = text or ""
    if author and author.lower() not in ("anonymous", "public comment"):
        parts = author.strip().split()
        if parts:
            names = [author, " ".join(parts)]
            if len(parts) > 1:
                names.append(parts[-1] + ", " + " ".join(parts[:-1]))
            for name in names:
                text = re.sub(r"(?<!\w)" + re.escape(name) + r"(?!\w)", "[filer]", text, flags=re.I)
    text = re.sub(r"(?im)^\s*(?:sincerely|respectfully|best regards)[, ]*\n[^\n]*", "[signature]", text)
    text = re.sub(r"(?i)\b\d{1,6} +[\w .-]{1,55} +(street|road|drive|lane|ave|avenue|blvd|st|rd)\b", "[address]", text)
    text = re.sub(r"(?i)[\w.+-]+@[\w.-]+\.\w+", "[email]", text)
    text = re.sub(r"(?<!\d)(?:\+?1[ .-]?)?\(?\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}(?!\d)", "[phone]", text)
    text = re.sub(r"\b\d{3}-\d{2}-\d{4}\b", "[id]", text)
    text = re.sub(r"(?im)^\s*(?:name|address|email|phone|signature|submitted by)\s*:[^\n]+", "[redacted]", text)
    return text


def comment_text(c):
    return redact(c.text, c.author)


class Gateway:
    def __init__(self):
        key = os.getenv("AI_GATEWAY_API_KEY", "")
        if not key or not key.strip() or key.strip() != key:
            raise GatewayError("AI_GATEWAY_API_KEY is missing or invalid")
        if (os.getenv("AI_GATEWAY_BASE_URL", BASE).rstrip("/") != BASE
                or os.getenv("ANTHROPIC_LOG") or os.getenv("ANTHROPIC_CUSTOM_HEADERS")
                or os.getenv("ANTHROPIC_AUTH_TOKEN")):
            raise GatewayError("Unsupported gateway configuration")
        self._sdk = Anthropic(api_key=key, base_url=BASE, max_retries=0,
                              http_client=httpx.Client(follow_redirects=False, trust_env=False))

    def send(self, *, messages, max_tokens, system=None, tools=None):
        kwargs = {}
        if system:
            kwargs["system"] = redact(system)
        if tools:
            kwargs["tools"] = tools
        try:
            response = self._sdk.messages.create(
                model=MODEL, max_tokens=max_tokens, messages=messages, **kwargs,
                extra_body={"providerOptions": {"gateway": {
                    "zeroDataRetention": True,
                    "disallowPromptTraining": True,
                }}},
            )
        except Exception:
            raise GatewayError("Gateway request failed. Analysis stopped.") from None
        if response.stop_reason == "refusal":
            raise RefusalError("Gateway declined the request")
        if response.stop_reason not in (("end_turn", "tool_use") if tools else ("end_turn",)):
            raise GatewayError("Incomplete gateway response")
        return response


def complete(client, prompt, max_tokens=16000, effort=None, system=None):
    if not isinstance(client, Gateway):
        raise GatewayError("A restricted Vercel gateway client is required")
    return client.send(messages=[{"role": "user", "content": redact(prompt)}],
                       max_tokens=max_tokens, system=system)


def text_of(response: Any) -> str:
    return "".join(getattr(block, "text", "") for block in response.content if block.type == "text")


def ask(client: Any, prompt: str, **kwargs: Any) -> str:
    return text_of(complete(client, prompt, **kwargs))

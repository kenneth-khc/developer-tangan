"""Any OpenAI-compatible chat-completions API (Groq, Cloudflare Workers AI, OpenRouter, Gemini, Ollama...),
called through LangChain's ChatOpenAI.

Structured output is negotiated per provider:
  schema  response_format json_schema (strict). Falls back to `object` if the provider rejects it.
  object  response_format json_object, with the schema in the prompt. Falls back to `prompt`.
  prompt  the schema in the prompt only.
Whatever comes back is validated against the schema; an invalid answer gets one repair attempt.
"""

import copy
import json
import re

import httpx
import openai
from langchain_core.messages import AIMessage, HumanMessage, SystemMessage
from langchain_openai import ChatOpenAI
from pydantic import BaseModel, ValidationError

from app.llm.base import JsonRequest, JsonResult, LLMError

MODES = ("schema", "object", "prompt")


def strict_schema(model: type[BaseModel]) -> dict:
    """Pydantic schema → the strict subset providers accept: refs inlined, every property required,
    no extra properties, no titles/defaults."""
    raw = model.model_json_schema()
    defs = raw.pop("$defs", {})

    def fix(node):
        if isinstance(node, dict):
            if "$ref" in node:
                return fix(copy.deepcopy(defs[node["$ref"].split("/")[-1]]))
            # "title"/"default" are dropped as schema keywords, but kept as property names (e.g. an idea's title)
            props = {k: fix(v) for k, v in node["properties"].items()} if isinstance(node.get("properties"), dict) \
                else None
            node = {k: fix(v) for k, v in node.items() if k not in ("title", "default", "properties")}
            if props is not None:
                node["properties"] = props
            if node.get("type") == "object" and "properties" in node:
                node["required"] = list(node["properties"])
                node["additionalProperties"] = False
            return node
        if isinstance(node, list):
            return [fix(x) for x in node]
        return node

    return fix(raw)


def extract_json(text: str) -> str:
    """Models sometimes wrap JSON in ```json fences or add a sentence around it."""
    text = text.strip()
    if m := re.search(r"```(?:json)?\s*(.*?)```", text, re.S):
        text = m.group(1).strip()
    if not text.startswith("{"):
        start, end = text.find("{"), text.rfind("}")
        if start != -1 and end > start:
            text = text[start:end + 1]
    return text


class OpenAICompatProvider:
    """One model behind an OpenAI-compatible API, called through LangChain's ChatOpenAI. The request body
    (structured-output mode, schema in the prompt) and the validation/repair are ours: providers differ in
    what they accept, and LangChain's with_structured_output can't fall back to looser modes."""

    def __init__(self, name: str, base_url: str, model: str, client: httpx.AsyncClient, api_key: str | None = None,
                 json_mode: str = "schema", extra: dict | None = None, timeout: float = 90,
                 headers: dict | None = None):
        if json_mode not in MODES:
            raise ValueError(f"json_mode must be one of {MODES}")
        self.name, self.model, self.client = name, model, client
        self.json_mode, self.extra, self.timeout = json_mode, extra or {}, timeout
        self.url, self.api_key = base_url.rstrip("/") + "/chat/completions", api_key
        self.chat = ChatOpenAI(
            model=model, base_url=base_url.rstrip("/"), api_key=api_key or "not-needed", timeout=timeout,
            max_retries=0,  # the chain decides what to do next; retrying here would only burn free quota
            http_async_client=client, default_headers=headers or None,
        )

    def _options(self, req: JsonRequest, mode: str) -> dict:
        # temperature 0 by default: the same input should give (nearly) the same answer.
        # max_tokens, not max_completion_tokens: every OpenAI-compatible provider accepts it.
        # EXTRA goes into the JSON body as-is (seed, reasoning_effort...) and may override temperature.
        opts: dict = {"temperature": req.temperature, "extra_body": {"max_tokens": req.max_tokens, **self.extra}}
        if mode == "schema":
            opts["response_format"] = {"type": "json_schema", "json_schema": {
                "name": req.schema.__name__.strip("_").lower() or "answer", "strict": True,
                "schema": strict_schema(req.schema)}}
        elif mode == "object":
            opts["response_format"] = {"type": "json_object"}
        return opts

    def _messages(self, req: JsonRequest, mode: str) -> list[dict]:
        system = req.system
        if mode != "schema":
            system += ("\n\nReply with only a JSON object (no markdown, no other text) that matches this JSON "
                       f"schema:\n{json.dumps(strict_schema(req.schema), separators=(',', ':'))}")
        return [{"role": "system", "content": system}, {"role": "user", "content": req.user}]

    async def _post(self, messages: list[dict], opts: dict) -> AIMessage:
        lc = [{"system": SystemMessage, "user": HumanMessage, "assistant": AIMessage}[m["role"]](m["content"])
              for m in messages]
        try:
            return await self.chat.ainvoke(lc, **opts)
        except openai.LengthFinishReasonError as e:  # raised by the SDK itself in json_schema mode
            raise LLMError(f"{self.name}'s answer was cut off", "too_large") from e
        except openai.ContentFilterFinishReasonError as e:
            raise LLMError(f"{self.name} declined the request", "refused") from e
        except openai.APITimeoutError as e:
            raise LLMError(f"{self.name} timed out", "unavailable") from e
        except openai.APIConnectionError as e:
            raise LLMError(f"couldn't reach {self.name}", "unavailable") from e
        except openai.APIStatusError as e:
            status = e.status_code
            if status in (401, 403):
                raise LLMError(f"{self.name} rejected the API key ({status})", "auth") from e
            if status == 429:
                retry = e.response.headers.get("retry-after")
                raise LLMError(f"{self.name} rate limit reached", "rate_limit",
                               float(retry) if retry and retry.replace(".", "", 1).isdigit() else None) from e
            if status == 413:
                raise LLMError(f"the request is too large for {self.name}", "too_large") from e
            if status == 400:
                raise LLMError(f"{self.name} rejected the request: {e.response.text[:300]}", "bad_output") from e
            raise LLMError(f"{self.name} returned HTTP {status}", "unavailable") from e
        except (openai.APIError, ValueError, KeyError, TypeError) as e:  # e.g. a non-JSON or malformed response
            raise LLMError(f"{self.name} returned an unreadable response", "unavailable") from e

    async def complete_json(self, req: JsonRequest) -> JsonResult:
        modes = list(MODES[MODES.index(self.json_mode):])
        tokens_in = tokens_out = 0
        messages = None
        repaired = False
        while modes:
            mode = modes[0]
            messages = messages or self._messages(req, mode)
            try:
                msg = await self._post(messages, self._options(req, mode))
            except LLMError as e:
                # A 400 on the structured-output setting: try the next, looser mode.
                if e.kind == "bad_output" and len(modes) > 1 and ("response_format" in str(e) or "schema" in str(e)
                                                                  or "json" in str(e).lower()):
                    modes.pop(0)
                    messages = None
                    continue
                raise
            usage = msg.usage_metadata or {}
            tokens_in += usage.get("input_tokens") or 0
            tokens_out += usage.get("output_tokens") or 0
            if msg.additional_kwargs.get("refusal"):
                raise LLMError(f"{self.name} declined the request", "refused")
            if msg.response_metadata.get("finish_reason") == "length":
                raise LLMError(f"{self.name}'s answer was cut off", "too_large")
            text = msg.content if isinstance(msg.content, str) else "".join(
                p.get("text", "") if isinstance(p, dict) else str(p) for p in msg.content)
            try:
                return JsonResult(req.schema.model_validate_json(extract_json(text)), tokens_in, tokens_out)
            except ValidationError as e:
                if repaired:
                    raise LLMError(f"{self.name}'s answer didn't match the expected format", "bad_output") from e
                repaired = True  # one repair attempt: show the model its answer and the errors
                messages = messages + [
                    {"role": "assistant", "content": text[:6000]},
                    {"role": "user", "content": "That answer is not valid JSON for the schema. Errors: "
                                                + "; ".join(f"{'.'.join(map(str, x['loc']))}: {x['msg']}"
                                                            for x in e.errors()[:10])
                                                + ". Reply again with only the corrected JSON object."}]
        raise LLMError(f"{self.name} couldn't produce structured output", "bad_output")

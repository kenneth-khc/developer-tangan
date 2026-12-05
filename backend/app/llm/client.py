"""The ONLY place that talks to the LLM. Everything goes through `LLM.structured(schema, system, user)`,
which returns a validated Pydantic object. Backed by LangChain's ChatOllama with JSON-schema structured
output; tests swap in a fake that implements the same protocol."""

import hashlib
import json
import logging
from typing import Protocol, TypeVar

import httpx
import ollama
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage
from langchain_ollama import ChatOllama
from pydantic import BaseModel

from app.config import Settings
from app.db import Database

log = logging.getLogger(__name__)
T = TypeVar("T", bound=BaseModel)


class LLMError(RuntimeError):
    pass


class LLMInvalidOutput(LLMError):
    """The model answered, but twice with output that fails the schema. Callers may degrade instead of failing."""


class LLM(Protocol):
    async def structured(self, schema: type[T], system: str, user: str, temperature: float = 0.0) -> T: ...


class OllamaLLM:
    def __init__(self, settings: Settings, retries: int = 1):
        self.settings = settings
        self.retries = retries
        self.chat = ChatOllama(
            model=settings.ollama_model,
            base_url=settings.ollama_host,
            temperature=0,  # default for judgements: same evidence + job => same tiers (and cacheable)
            seed=7,
            num_ctx=settings.ollama_num_ctx,
            keep_alive=settings.ollama_keep_alive,
            client_kwargs={"timeout": settings.ollama_timeout},
        )

    async def warmup(self) -> None:
        """Load the model into memory ahead of the first analysis. Best-effort; errors are logged only."""
        try:
            await self.chat.model_copy(update={"num_predict": 1}).ainvoke([HumanMessage("Reply with OK.")])
            log.info("Ollama model %s is loaded", self.settings.ollama_model)
        except Exception as exc:
            log.warning("Ollama warm-up skipped: %s", exc)

    async def structured(self, schema: type[T], system: str, user: str, temperature: float = 0.0) -> T:
        """temperature 0 for judgements; higher only for creative output (project ideas). The seed stays fixed,
        so even a creative call returns the same answer for the same prompt, which keeps caching honest."""
        chat = self.chat if temperature == 0 else self.chat.model_copy(update={"temperature": temperature})
        runnable = chat.with_structured_output(schema, method="json_schema", include_raw=True)
        messages: list[BaseMessage] = [SystemMessage(system), HumanMessage(user)]
        last_error: Exception | None = None
        for attempt in range(self.retries + 1):
            try:
                out = await runnable.ainvoke(messages)
            except (httpx.ConnectError, ConnectionError) as exc:
                raise LLMError(
                    f"Ollama is not reachable at {self.settings.ollama_host}. Start it with `ollama serve`."
                ) from exc
            except ollama.ResponseError as exc:
                hint = f" Run `ollama pull {self.settings.ollama_model}`." if exc.status_code == 404 else ""
                raise LLMError(f"Ollama error: {exc.error}.{hint}") from exc
            parsed, error = out.get("parsed"), out.get("parsing_error")
            if parsed is not None and error is None:
                return parsed if isinstance(parsed, schema) else schema.model_validate(parsed)
            last_error = error or ValueError("empty response")
            log.warning("LLM output failed %s validation (attempt %d): %s", schema.__name__, attempt + 1, last_error)
            raw = out.get("raw")
            if isinstance(raw, AIMessage):
                messages = [*messages, raw]
            messages = [
                *messages,
                HumanMessage(
                    f"That output was invalid ({last_error}). Reply again with only valid JSON for the schema."
                ),
            ]
        raise LLMInvalidOutput(f"LLM did not return a valid {schema.__name__}: {last_error}")


class CachedLLM:
    """Caches validated structured outputs in SQLite, keyed by model + schema + prompts. With temperature 0 the
    model is deterministic, so a cache hit returns exactly what a new call would. Re-running the same profile
    and job (e.g. a demo) becomes instant."""

    def __init__(self, inner: LLM, db: Database, model: str, ttl_hours: float):
        self.inner, self.db, self.model, self.ttl = inner, db, model, ttl_hours * 3600

    def __getattr__(self, name: str):  # expose warmup() etc. of the wrapped client
        return getattr(self.inner, name)

    async def structured(self, schema: type[T], system: str, user: str, temperature: float = 0.0) -> T:
        payload = json.dumps(
            [self.model, schema.__name__, schema.model_json_schema(), system, user, temperature], sort_keys=True
        )
        key = hashlib.sha256(payload.encode()).hexdigest()
        cached = self.db.get_llm_cache(key, self.ttl)
        if cached is not None:
            try:
                return schema.model_validate(cached)
            except ValueError:
                pass
        result = await self.inner.structured(schema, system, user, temperature)
        self.db.set_llm_cache(key, result.model_dump())
        return result


async def ollama_status(settings: Settings) -> dict:
    """Reachability and whether the configured model is pulled."""
    try:
        async with httpx.AsyncClient(timeout=5) as client:
            response = await client.get(f"{settings.ollama_host}/api/tags")
            response.raise_for_status()
    except (httpx.HTTPError, ValueError):
        return {"reachable": False, "model": settings.ollama_model, "model_pulled": False}
    names = {model.get("name", "") for model in response.json().get("models", [])}
    wanted = settings.ollama_model
    pulled = wanted in names or f"{wanted}:latest" in names
    return {"reachable": True, "model": wanted, "model_pulled": pulled}

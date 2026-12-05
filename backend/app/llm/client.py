"""The /api pipeline's model client: `LLM.structured(schema, system, user, task=...)`.

It runs the same provider chains as /v1 AI mode (LLM_PROVIDERS, LLM_PROVIDERS_<TASK>; LangChain with_fallbacks,
see chain.py), and caches every validated answer in SQLite (llm_cache) so re-running the same profile and job,
e.g. a rehearsed demo, is instant and spends no free-tier quota. The key includes the models, schema, prompts
and temperature.
"""

import hashlib
import json
import logging
from typing import TypeVar

from pydantic import BaseModel

from app.db import Database
from app.llm.base import JsonRequest, Provider
from app.llm.chain import Chain, ChainError

log = logging.getLogger(__name__)
T = TypeVar("T", bound=BaseModel)


class LLMUnavailable(RuntimeError):
    """Every configured model failed (or none is configured) for a step. The pipeline falls back to rules."""


class LLM:
    def __init__(self, chains: dict[str, list[Provider]], runner: Chain | None = None, db: Database | None = None,
                 ttl_hours: float = 6.0, max_tokens: int = 4096):
        self.chains, self.runner, self.db = chains, runner or Chain(), db
        self.ttl, self.max_tokens = ttl_hours * 3600, max_tokens

    def available(self, task: str) -> bool:
        return bool(self.chains.get(task))

    def labels(self, task: str) -> list[str]:
        return [self.runner.label(p) for p in self.chains.get(task, [])]

    async def structured(self, schema: type[T], system: str, user: str, temperature: float = 0.0, *,
                         task: str) -> T:
        chain = self.chains.get(task, [])
        if not chain:
            raise LLMUnavailable(f"no AI model is configured for {task} (set LLM_PROVIDERS)")
        key = None
        if self.db is not None:
            payload = json.dumps([self.labels(task), schema.__name__, schema.model_json_schema(), system, user,
                                  temperature], sort_keys=True)
            key = hashlib.sha256(payload.encode()).hexdigest()
            cached = self.db.get_llm_cache(key, self.ttl)
            if cached is not None:
                try:
                    return schema.model_validate(cached)
                except ValueError:
                    pass
        req = JsonRequest(task=task, system=system, user=user, schema=schema, max_tokens=self.max_tokens,
                          temperature=temperature)
        try:
            result, provider = await self.runner.run(chain, req)
        except ChainError as exc:
            log.warning("All models failed for %s: %s", task, exc)
            raise LLMUnavailable(str(exc)) from exc
        log.info("%s answered by %s", task, self.runner.label(provider))
        if key is not None:
            self.db.set_llm_cache(key, result.data.model_dump())
        return result.data

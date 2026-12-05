"""Try providers in order until one answers. Free tiers run out often, so this is the normal path.

The chain is a LangChain runnable: one RunnableLambda per provider, joined with `with_fallbacks`. Every
exception moves on to the next provider (the default `exceptions_to_handle`), so it doesn't depend on which
SDK raised what. Around each provider sit two things LangChain doesn't do:
  - a short wait-and-retry when a per-minute limit says when to come back (retry-after <= LLM_MAX_WAIT);
  - a cooldown, so a provider that just failed is skipped instantly by the next calls instead of waited on.
"""

import asyncio
import os
import time

from langchain_core.runnables import Runnable, RunnableLambda

from app.llm.base import JsonRequest, JsonResult, LLMError, Provider

MAX_WAIT = float(os.getenv("LLM_MAX_WAIT", "20"))  # seconds worth waiting on a per-minute limit
COOLDOWN = {"auth": 600.0, "unavailable": 60.0, "rate_limit": 60.0}


class ChainError(Exception):
    """Every provider in the chain failed. Failed providers rest for a while (see COOLDOWN), so the
    next step skips them instantly instead of waiting on them again."""


class _Resting(Exception):
    pass


class Chain:
    def __init__(self):
        self._cooldown: dict[int, tuple[float, str]] = {}  # id(provider) -> (time it may be used again, why)

    def label(self, p: Provider) -> str:
        return f"{p.name}/{p.model}"

    def _step(self, p: Provider, errors: list[str]) -> Runnable:
        async def call(req: JsonRequest) -> tuple[JsonResult, Provider]:
            until, why = self._cooldown.get(id(p), (0.0, ""))
            if until > time.monotonic():
                left = round(until - time.monotonic())
                errors.append(f"{self.label(p)} is resting ({left}s left) after an earlier error: {why}")
                raise _Resting(self.label(p))
            for attempt in (1, 2):
                try:
                    return await p.complete_json(req), p
                except LLMError as e:
                    if e.kind == "rate_limit" and attempt == 1 and e.retry_after is not None \
                            and e.retry_after <= MAX_WAIT:
                        await asyncio.sleep(e.retry_after)  # a per-minute limit: worth the wait
                        continue
                    errors.append(f"{self.label(p)}: {e}")
                    if e.kind in COOLDOWN:
                        rest = max(COOLDOWN[e.kind], e.retry_after or 0)
                        self._cooldown[id(p)] = (time.monotonic() + rest, str(e))
                    raise
                except Exception as e:  # a bug or an SDK surprise: still move on to the next provider
                    errors.append(f"{self.label(p)}: {e.__class__.__name__}: {e}")
                    raise
            raise AssertionError("unreachable")

        return RunnableLambda(call, name=self.label(p))

    async def run(self, providers: list[Provider], req: JsonRequest) -> tuple[JsonResult, Provider]:
        if not providers:
            raise ChainError("no AI provider is configured for this step")
        errors: list[str] = []
        first, *rest = [self._step(p, errors) for p in providers]
        runnable = first.with_fallbacks(rest) if rest else first
        try:
            return await runnable.ainvoke(req)
        except Exception as e:
            raise ChainError("; ".join(errors) or str(e)) from e

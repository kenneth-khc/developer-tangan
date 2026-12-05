from pydantic import BaseModel

from app.llm.client import CachedLLM


class Answer(BaseModel):
    value: int


class CountingLLM:
    def __init__(self):
        self.calls = 0

    async def structured(self, schema, system, user, temperature=0.0):
        self.calls += 1
        return schema(value=len(user))

    async def warmup(self):
        return "warm"


async def test_cache_hits_on_identical_prompts_only(db):
    inner = CountingLLM()
    llm = CachedLLM(inner, db, "qwen", ttl_hours=1)
    first = await llm.structured(Answer, "sys", "hello")
    again = await llm.structured(Answer, "sys", "hello")
    other = await llm.structured(Answer, "sys", "hello world")
    assert first == again == Answer(value=5) and other.value == 11
    assert inner.calls == 2
    assert await llm.warmup() == "warm"  # wrapped client methods stay reachable


async def test_cache_is_per_model(db):
    inner = CountingLLM()
    await CachedLLM(inner, db, "model-a", ttl_hours=1).structured(Answer, "s", "u")
    await CachedLLM(inner, db, "model-b", ttl_hours=1).structured(Answer, "s", "u")
    assert inner.calls == 2


async def test_cache_is_per_temperature(db):
    inner = CountingLLM()
    llm = CachedLLM(inner, db, "qwen", ttl_hours=1)
    await llm.structured(Answer, "s", "u")
    await llm.structured(Answer, "s", "u", temperature=0.8)
    await llm.structured(Answer, "s", "u", temperature=0.8)
    assert inner.calls == 2

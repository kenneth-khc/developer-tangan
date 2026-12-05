"""The provider layer: the OpenAI-compatible client against a mock server, the fallback chain, and
choosing providers through environment variables."""

import json

import httpx
import pytest
from pydantic import BaseModel

from app.ai import _Idea, _IdeasOut, _JobOut
from app.llm import JsonRequest, LLMError
from app.llm.chain import Chain, ChainError
from app.llm.config import build_provider, load_chains
from app.llm.openai_compat import OpenAICompatProvider, extract_json, strict_schema


class Answer(BaseModel):
    skill: str
    years: float | None


REQ = JsonRequest(task="read_job", system="Read the job.", user="Python, 2 years", schema=Answer)


def completion(content: str, finish="stop"):
    return {"choices": [{"message": {"role": "assistant", "content": content}, "finish_reason": finish}],
            "usage": {"prompt_tokens": 50, "completion_tokens": 10}}


def provider(handler, json_mode="schema", **kw):
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return OpenAICompatProvider("groq", "https://api.groq.com/openai/v1", "openai/gpt-oss-120b", client,
                                api_key="k", json_mode=json_mode, **kw)


def test_strict_schema_is_what_providers_accept():
    s = strict_schema(_IdeasOut)
    idea = s["properties"]["ideas"]["items"]
    assert "$ref" not in json.dumps(s) and "$defs" not in s and '"title": "' not in json.dumps(s)
    assert idea["additionalProperties"] is False and set(idea["required"]) == set(idea["properties"])
    assert set(idea["properties"]) == set(_Idea.model_fields)  # a field named "title" is not a schema title
    assert "title" in idea["required"]
    assert {"type": "null"} in idea["properties"]["builds_on"]["anyOf"]  # optional = nullable, still required
    assert strict_schema(_JobOut)["properties"]["required"]["items"]["additionalProperties"] is False


def test_extract_json():
    assert extract_json('```json\n{"a": 1}\n```') == '{"a": 1}'
    assert extract_json('Sure! {"a": 1} Hope that helps') == '{"a": 1}'


async def test_schema_request_and_usage():
    seen = {}

    def handler(request):
        seen["auth"] = request.headers["authorization"]
        seen["url"] = str(request.url)
        seen["body"] = json.loads(request.content)
        return httpx.Response(200, json=completion('{"skill": "Python", "years": 2}'))

    res = await provider(handler, extra={"reasoning_effort": "medium"}).complete_json(REQ)
    b = seen["body"]
    assert seen["url"] == "https://api.groq.com/openai/v1/chat/completions" and seen["auth"] == "Bearer k"
    assert b["response_format"]["type"] == "json_schema" and b["response_format"]["json_schema"]["strict"] is True
    assert b["reasoning_effort"] == "medium" and b["model"] == "openai/gpt-oss-120b"
    assert b["temperature"] == 0  # as repeatable as the model allows
    assert res.data == Answer(skill="Python", years=2) and (res.input_tokens, res.output_tokens) == (50, 10)


async def test_falls_back_to_looser_json_modes():
    modes = []

    def handler(request):
        body = json.loads(request.content)
        mode = body.get("response_format", {}).get("type", "prompt")
        modes.append(mode)
        if mode != "prompt":
            return httpx.Response(400, json={"error": {"message": f"response_format {mode} is not supported"}})
        assert "JSON schema" in body["messages"][0]["content"]  # schema moved into the prompt
        return httpx.Response(200, json=completion('Here you go:\n```json\n{"skill": "SQL", "years": null}\n```'))

    res = await provider(handler).complete_json(REQ)
    assert modes == ["json_schema", "json_object", "prompt"] and res.data.skill == "SQL"


async def test_repairs_an_invalid_answer_once():
    calls = []

    def handler(request):
        body = json.loads(request.content)
        calls.append(body["messages"])
        if len(calls) == 1:
            return httpx.Response(200, json=completion('{"skill": "Go"}'))  # missing "years"
        assert "not valid JSON for the schema" in body["messages"][-1]["content"]
        return httpx.Response(200, json=completion('{"skill": "Go", "years": 1}'))

    res = await provider(handler, json_mode="object").complete_json(REQ)
    assert res.data.years == 1 and len(calls) == 2


@pytest.mark.parametrize("status,kind", [(401, "auth"), (429, "rate_limit"), (503, "unavailable"), (413, "too_large")])
async def test_http_errors_are_classified(status, kind):
    p = provider(lambda r: httpx.Response(status, headers={"retry-after": "7"}, json={}))
    with pytest.raises(LLMError) as e:
        await p.complete_json(REQ)
    assert e.value.kind == kind
    if kind == "rate_limit":
        assert e.value.retry_after == 7


async def test_cut_off_answer():
    p = provider(lambda r: httpx.Response(200, json=completion('{"skill": "Go", "ye', finish="length")))
    with pytest.raises(LLMError, match="cut off"):
        await p.complete_json(REQ)


# ---------- the chain ----------

class Scripted:
    def __init__(self, name, *outcomes):
        self.name, self.model, self.outcomes, self.calls = name, "m", list(outcomes), 0

    async def complete_json(self, req):
        self.calls += 1
        out = self.outcomes.pop(0)
        if isinstance(out, Exception):
            raise out
        return out


async def test_chain_waits_briefly_on_a_per_minute_limit(monkeypatch):
    slept = []

    async def fake_sleep(s):
        slept.append(s)

    monkeypatch.setattr("app.llm.chain.asyncio.sleep", fake_sleep)
    p = Scripted("groq", LLMError("limit", "rate_limit", retry_after=3), "ok")
    assert (await Chain().run([p], REQ))[0] == "ok" and slept == [3]


async def test_chain_moves_on_and_rests_failed_providers():
    chain = Chain()
    a = Scripted("groq", LLMError("limit", "rate_limit", retry_after=3600))
    b = Scripted("cloudflare", "first", "second")
    assert (await chain.run([a, b], REQ))[0] == "first"
    assert (await chain.run([a, b], REQ))[0] == "second"
    assert a.calls == 1  # resting: not tried again
    c = Scripted("openrouter", LLMError("bad", "bad_output"))
    with pytest.raises(ChainError, match="resting.*openrouter/m: bad"):
        await chain.run([a, c], REQ)


# ---------- configuration ----------

@pytest.fixture
def env(monkeypatch):
    for k in ("LLM_PROVIDERS", "GROQ_API_KEY", "CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID",
              "OPENROUTER_API_KEY", "GEMINI_API_KEY"):
        monkeypatch.delenv(k, raising=False)
    for t in ("READ_JOB", "JUDGE_EVIDENCE", "PROJECT_IDEAS"):
        monkeypatch.delenv(f"LLM_PROVIDERS_{t}", raising=False)
    return monkeypatch


def test_presets_and_per_step_chains(env):
    env.setenv("GROQ_API_KEY", "g")
    env.setenv("CLOUDFLARE_API_TOKEN", "c")
    env.setenv("CLOUDFLARE_ACCOUNT_ID", "acc123")
    env.setenv("LLM_PROVIDERS", "groq,cloudflare")
    env.setenv("LLM_PROVIDERS_READ_JOB", "groq:qwen/qwen3.8-27b,groq")
    chains, problems = load_chains(httpx.AsyncClient())
    assert problems == []
    label = lambda ps: [f"{p.name}/{p.model}" for p in ps]  # noqa: E731
    assert label(chains["read_job"]) == ["groq/qwen/qwen3.8-27b", "groq/openai/gpt-oss-120b"]
    assert label(chains["judge_evidence"]) == ["groq/openai/gpt-oss-120b", "cloudflare/@cf/openai/gpt-oss-120b"]
    cf = chains["judge_evidence"][1]
    assert cf.url == "https://api.cloudflare.com/client/v4/accounts/acc123/ai/v1/chat/completions"
    assert "reasoning_effort" not in chains["read_job"][0].extra  # only gpt-oss takes it
    assert chains["judge_evidence"][0] is chains["project_ideas"][0]  # one provider object, shared limits


def test_missing_keys_are_reported_not_fatal(env):
    env.setenv("LLM_PROVIDERS", "groq,mock,nonsense")
    chains, problems = load_chains(httpx.AsyncClient())
    assert [p.name for p in chains["read_job"]] == ["mock"]
    assert any("GROQ_API_KEY" in p for p in problems) and any("LLM_NONSENSE_BASE_URL" in p for p in problems)


def test_custom_provider_from_env(env):
    env.setenv("LLM_MY_CLOUD_BASE_URL", "https://llm.example.com/v1/")
    env.setenv("LLM_MY_CLOUD_MODEL", "big-model")
    env.setenv("LLM_MY_CLOUD_API_KEY", "secret")
    env.setenv("LLM_MY_CLOUD_EXTRA", '{"temperature": 0}')
    p = build_provider("my-cloud", httpx.AsyncClient())
    assert (p.url, p.model, p.api_key, p.json_mode, p.extra) == (
        "https://llm.example.com/v1/chat/completions", "big-model", "secret", "object", {"temperature": 0})
    assert build_provider("ollama:llama3.3", httpx.AsyncClient()).model == "llama3.3"  # local, no key needed


def test_register_a_non_openai_provider(env):
    from app.llm.config import _CUSTOM, register_provider

    register_provider("special", lambda client, model: Scripted("special", "hi"))
    try:
        env.setenv("LLM_PROVIDERS", "special")
        chains, _ = load_chains(httpx.AsyncClient())
        assert chains["read_job"][0].name == "special"
    finally:
        _CUSTOM.pop("special")


def test_network_errors_have_a_readable_message():
    import httpx
    from app.parsers import request_failed
    assert str(request_failed("GitHub", httpx.ReadTimeout(""))) == "GitHub request failed: timed out"
    assert str(request_failed("GitHub", httpx.ConnectError(""))) == "GitHub request failed: couldn't connect"


async def test_resting_provider_says_why():
    """A provider in cooldown must still report the error that put it there, or nobody can tell a used-up
    quota from a bad key."""
    from app.llm.base import JsonRequest, LLMError
    from app.llm.chain import Chain, ChainError
    from pydantic import BaseModel

    class A(BaseModel):
        x: int

    class Limited:
        name, model = "groq", "m"

        async def complete_json(self, req):
            raise LLMError("groq rate limit reached (tokens per minute)", "rate_limit", retry_after=30)

    chain, p = Chain(), Limited()
    req = JsonRequest(task="read_job", system="s", user="u", schema=A)
    for _ in range(2):
        try:
            await chain.run([p], req)
        except ChainError as e:
            last = str(e)
    assert "resting" in last and "tokens per minute" in last and "s left" in last

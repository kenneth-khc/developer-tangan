"""AI mode without a real model: a fake provider returns canned answers, and the checks on those
answers (quotes, evidence IDs, tutorial IDs) and the fallbacks are tested. test_llm.py covers the
provider layer itself."""

import json
import re
from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient

from app.ai import AIEngine, _JobOut, _JudgeOut, evidence_catalog, job_from_ai, judgments_from_ai, redact
from app.ai import AIError
from app.llm import JsonRequest, JsonResult, LLMError
from app.llm.config import TASKS
from app.main import Services, app, get_services
from app.models import AIUsage
from app.parsers.resume import parse_resume_text
from app.scoring import merge_profiles
from conftest import allow_all, router

TITLE = "Backend Engineer Intern"
POSTING = ("We are hiring a backend intern. Requirements: experience with Go or Java microservices, solid SQL, "
           "and deploying containers on Kubernetes. Nice to have: exposure to Kafka and gRPC. You will also "
           "present your findings to stakeholders every sprint.")


def job_answer(**over):
    base = {
        "required": [
            {"skill": "Go", "alternatives": ["Java"], "quote": "experience with Go or Java microservices", "coding": True},
            {"skill": "SQL", "alternatives": [], "quote": "solid SQL", "coding": True},
            {"skill": "kubernetes", "alternatives": [], "quote": "deploying containers on Kubernetes", "coding": True},
            {"skill": "Stakeholder Communication", "alternatives": [], "quote": "present your findings to stakeholders",
             "coding": False},
            {"skill": "Rust", "alternatives": [], "quote": "strong Rust experience", "coding": True},  # not in the posting
        ],
        "preferred": [{"skill": "Kafka", "alternatives": [], "quote": "exposure to Kafka", "coding": True},
                      {"skill": "gRPC", "alternatives": [], "quote": "Kafka and gRPC", "coding": True}],
        "min_years": None, "seniority": "intern", "education": "bachelor", "education_flexible": True,
        "student_role": True,
    }
    return {**base, **over}


def resume_id(user: str, text: str) -> str:
    return re.search(r"^(R\d+): .*" + re.escape(text), user, re.M).group(1)


def judge_answer(req):
    user = req.user
    go = resume_id(user, "Built Go microservices")
    sql = resume_id(user, "Designed PostgreSQL schemas")
    return {"judgments": [
        {"requirement": "Go or Java", "level": "strong", "shown_in_real_work": True, "evidence_ids": [go],
         "reason": "You built Go microservices at Acme Cloud."},
        {"requirement": "sql", "level": "moderate", "shown_in_real_work": True, "evidence_ids": [sql, "R999"],
         "reason": "Your PostgreSQL schema work shows SQL."},
        {"requirement": "Kubernetes", "level": "strong", "shown_in_real_work": True, "evidence_ids": ["X1"],
         "reason": "Made-up evidence."},  # no valid ID: must become missing
        {"requirement": "Not a requirement", "level": "strong", "shown_in_real_work": True, "evidence_ids": [go],
         "reason": "Ignored."},
    ]}


def ideas_answer(req):
    offered = re.findall(r"^(byox-\d+) \|", req.user, re.M)
    ideas = json.loads(json.dumps(IDEAS))
    ideas["ideas"][0]["tutorial_ids"] = [offered[0], "byox-99999"]  # a real offered ID and an invented one
    return ideas


IDEAS = {"ideas": [
    {"difficulty": "hard", "title": "Event pipeline on Kubernetes", "skills": ["Kubernetes", "Kafka"],
     "why": "Shows the deployment skills this job needs.", "steps": ["Write a Go service", "Deploy it with Helm"],
     "effort": "2–4 weeks", "builds_on": "KVSTORE", "tutorial_ids": ["byox-1", "byox-99999"]},
    {"difficulty": "easy", "title": "Weekly findings deck", "skills": ["Stakeholder Communication"],
     "why": "The role presents findings every sprint.", "steps": ["Pick a metric", "Present it"],
     "effort": "weekend", "builds_on": "a repo that doesn't exist", "tutorial_ids": []},
    {"difficulty": "medium", "title": "Deploy kvstore to a local cluster", "skills": ["Kubernetes"],
     "why": "Just enough Kubernetes to close the gap.", "steps": ["Write a manifest", "Run it on kind"],
     "effort": "1–2 weeks", "builds_on": None, "tutorial_ids": []},
    {"difficulty": "easy", "title": "A second easy idea", "skills": [], "why": "Extra.", "steps": ["Do it"],
     "effort": "weekend", "builds_on": None, "tutorial_ids": []},
]}

ANSWERS = {"_JobOut": job_answer(), "_JudgeOut": judge_answer, "_IdeasOut": ideas_answer}


class FakeProvider:
    """Answers each task from a table: a dict, a callable(request) or an exception to raise."""

    def __init__(self, answers, name="fake", model="test-model"):
        self.answers, self.name, self.model, self.calls = answers, name, model, []

    async def complete_json(self, req: JsonRequest) -> JsonResult:
        self.calls.append(req)
        ans = self.answers[req.schema.__name__]
        if isinstance(ans, Exception):
            raise ans
        if callable(ans):
            ans = ans(req)
        return JsonResult(req.schema.model_validate(ans), input_tokens=1000, output_tokens=200)


def fake_engine(answers=None, *more):
    provider = FakeProvider(answers or ANSWERS)
    chain = [provider, *more]
    return AIEngine(httpx.AsyncClient(), chains={t: chain for t in TASKS}), provider


# ---------- checking the model's answers ----------

def test_job_requirements_must_quote_the_posting():
    job = job_from_ai(_JobOut.model_validate(job_answer()), TITLE, POSTING)
    assert job.read_by == "ai"
    assert job.required_any == [["Go", "Java"]]
    assert job.required_skills == ["SQL", "Kubernetes"]  # canonical spelling kept
    assert job.not_analysed == ["Stakeholder Communication"]  # not a coding skill
    assert "Rust" not in job.required_skills  # its quote isn't in the posting
    assert job.preferred_skills == ["Kafka", "gRPC"]
    assert job.education_level is None  # student role: no degree requirement
    assert any("1 requirement(s)" in w for w in job.warnings)


def test_job_with_nothing_quotable_is_an_error():
    bad = job_answer(required=[{"skill": "Rust", "alternatives": [], "quote": "invented", "coding": True}],
                     preferred=[])
    with pytest.raises(AIError):
        job_from_ai(_JobOut.model_validate(bad), TITLE, POSTING)


def test_judgments_need_real_evidence(resume_text):
    profile = merge_profiles([parse_resume_text(resume_text)])
    job = job_from_ai(_JobOut.model_validate(job_answer()), TITLE, POSTING)
    items = evidence_catalog(profile)
    user = "\n".join(f"{i}: {t}" for i, (t, _, _) in items.items())
    labels = [("Go or Java", True), ("SQL", True), ("Kubernetes", True)]
    out = judgments_from_ai(_JudgeOut.model_validate(judge_answer(SimpleNamespace(user=user))), labels, items)
    assert out["Go or Java"].level == "strong" and out["Go or Java"].shown
    assert out["Go or Java"].evidence[0].source == "resume" and out["Go or Java"].evidence[0].kind == "work"
    assert out["SQL"].level == "moderate" and len(out["SQL"].evidence) == 1  # R999 doesn't exist
    assert out["Kubernetes"].level == "missing" and "No evidence was cited" in out["Kubernetes"].reason
    assert set(out) == {"Go or Java", "SQL", "Kubernetes"}
    assert job.required_any  # sanity


# ---------- through the API ----------

@pytest.fixture
def api(monkeypatch):
    monkeypatch.delenv("API_KEYS", raising=False)

    def make(engine):
        services = Services(httpx.AsyncClient(transport=httpx.MockTransport(router())), ai=engine)
        services.website.check_url = allow_all
        app.dependency_overrides[get_services] = lambda: services
        return TestClient(app)

    yield make
    app.dependency_overrides.clear()


def body(resume_text, mode="ai"):
    return {"job": {"title": TITLE, "description": POSTING}, "resume": {"text": resume_text}, "mode": mode}


def test_analyze_in_ai_mode(api, resume_text):
    engine, provider = fake_engine()
    with api(engine) as c:
        r = c.post("/v1/analyze/json", json=body(resume_text))
    assert r.status_code == 200, r.text
    rep = r.json()
    a = rep["analysis"]
    assert a["mode"] == "ai" and a["ai_steps"] == ["read_job", "judge_evidence", "project_ideas"]
    assert a["usage"]["calls"] == 3 and a["usage"]["input_tokens"] == 3000
    assert a["usage"]["providers"] == {t: "fake/test-model" for t in TASKS}
    assert rep["job"]["read_by"] == "ai"

    by = {m["skill"]: m for m in rep["skill_matches"]}
    assert by["Go or Java"]["status"] == "strong" and "Acme Cloud" in by["Go or Java"]["reason"]
    assert by["Kubernetes"]["status"] == "missing"
    assert "Stakeholder Communication" not in by and "Stakeholder Communication" in rep["job"]["not_analysed"]
    assert "Go" in rep["narrative"]["strengths"]

    ideas = rep["project_ideas"]
    assert [i["difficulty"] for i in ideas] == ["easy", "medium", "hard"]  # sorted, one per tier
    assert ideas[0]["title"] == "Weekly findings deck"  # the duplicate easy idea was dropped
    hard = ideas[2]
    assert hard["builds_on"] == "kvstore"  # matched case-insensitively to a real project
    assert len(hard["tutorials"]) == 1  # the invented ID was dropped
    assert ideas[0]["builds_on"] is None
    assert rep["recommendations"][0].startswith("Project idea (easy)")
    assert "raw_sections" not in rep["profile"]  # resume text isn't echoed back

    # privacy and size: the resume header (name, email) is never sent, and prompts stay compact
    judge = next(r for r in provider.calls if r.task == "judge_evidence")
    assert "alex@example.com" not in judge.user and "Alex Rivera" not in judge.user
    assert all(len(r.user) < 20000 for r in provider.calls)
    ideas_req = next(r for r in provider.calls if r.task == "project_ideas")
    assert ideas_req.user.count("byox-") <= 25


def test_redact():
    assert redact("Call +60 12-345 6789 or mail a.b@x.co") == "Call [phone] or mail [email]"
    assert redact("Mar 2021 - 2023, 20k requests/sec") == "Mar 2021 - 2023, 20k requests/sec"


def test_rules_mode_never_calls_a_model(api, resume_text):
    engine, provider = fake_engine()
    with api(engine) as c:
        rep = c.post("/v1/analyze/json", json=body(resume_text, mode="rules")).json()
    assert provider.calls == [] and rep["analysis"]["mode"] == "rules" and rep["project_ideas"] == []


def test_same_input_gives_the_same_report(api, resume_text):
    engine, provider = fake_engine()
    with api(engine) as c:
        first = c.post("/v1/analyze/json", json=body(resume_text)).json()
        second = c.post("/v1/analyze/json", json=body(resume_text)).json()
    assert len(provider.calls) == 3  # the second analysis was answered from the cache
    assert second["analysis"]["usage"]["cached"] == list(TASKS) and second["analysis"]["usage"]["calls"] == 0
    for r in (first, second):
        r["analysis"].pop("usage")
    assert first == second


def test_falls_through_to_the_next_provider(api, resume_text):
    down = FakeProvider({k: LLMError("groq rate limit reached", "rate_limit") for k in ("_JobOut", "_JudgeOut",
                                                                                       "_IdeasOut")}, name="groq")
    backup = FakeProvider(ANSWERS, name="cloudflare")
    engine = AIEngine(httpx.AsyncClient(), chains={t: [down, backup] for t in TASKS})
    with api(engine) as c:
        a = c.post("/v1/analyze/json", json=body(resume_text)).json()["analysis"]
    assert a["mode"] == "ai" and set(a["usage"]["providers"].values()) == {"cloudflare/test-model"}
    assert len(down.calls) == 1  # after the rate limit it rests, so later steps skip it at once


def test_all_providers_down_uses_rules(api, resume_text):
    err = LLMError("couldn't reach groq", "unavailable")
    engine, provider = fake_engine({"_JobOut": err, "_JudgeOut": err, "_IdeasOut": err})
    with api(engine) as c:
        r = c.post("/v1/analyze/json", json=body(resume_text))
    assert r.status_code == 200
    a = r.json()["analysis"]
    assert a["mode"] == "rules" and len(provider.calls) == 1
    assert "couldn't reach groq" in a["warnings"][0] and "resting" in a["warnings"][1]


def test_one_bad_step_gives_mixed_mode(api, resume_text):
    answers = {**ANSWERS, "_IdeasOut": {"ideas": []}}
    engine, _ = fake_engine(answers)
    with api(engine) as c:
        rep = c.post("/v1/analyze", data={"job_title": TITLE, "job_description": POSTING, "mode": "ai"},
                     files={"resume": ("cv.txt", resume_text.encode(), "text/plain")}).json()
    assert rep["analysis"]["mode"] == "mixed" and rep["analysis"]["ai_steps"] == ["read_job", "judge_evidence"]
    assert any("Suggesting projects" in w for w in rep["analysis"]["warnings"])
    assert rep["narrative"]["next_steps"]  # the rule-based suggestions are still there


def test_ai_not_configured(api, resume_text, monkeypatch):
    monkeypatch.delenv("LLM_PROVIDERS", raising=False)
    with api(AIEngine(httpx.AsyncClient())) as c:
        rep = c.post("/v1/analyze/json", json=body(resume_text)).json()
        health = c.get("/health").json()
    assert rep["analysis"]["mode"] == "rules" and "isn't set up" in rep["analysis"]["warnings"][0]
    assert health["configured"]["ai"] is False


def test_mock_provider_end_to_end(api, resume_text, monkeypatch):
    """LLM_PROVIDERS=mock: free, offline, passes the same checks as a real model."""
    monkeypatch.setenv("LLM_PROVIDERS", "mock")
    with api(AIEngine(httpx.AsyncClient())) as c:
        rep = c.post("/v1/analyze/json", json=body(resume_text)).json()
        health = c.get("/health").json()
    a = rep["analysis"]
    assert a["mode"] == "ai", a
    assert any("mock provider" in w for w in a["warnings"])
    assert [i["difficulty"] for i in rep["project_ideas"]] == ["easy", "medium", "hard"] and rep["job"]["read_by"] == "ai"
    assert health["ai_providers"]["read_job"] == ["mock/rules-based"]


def test_job_parse_endpoint_ai_mode(api):
    engine, _ = fake_engine()
    with api(engine) as c:
        j = c.post("/v1/job/parse?mode=ai", json={"title": TITLE, "description": POSTING}).json()
    assert j["read_by"] == "ai" and j["required_any"] == [["Go", "Java"]]


def test_cited_evidence_keeps_its_reference(resume_text):
    profile = merge_profiles([parse_resume_text(resume_text)])
    items = evidence_catalog(profile)
    user = "\n".join(f"{i}: {t}" for i, (t, _, _) in items.items())
    labels = [("Go or Java", True), ("SQL", True), ("Kubernetes", True)]
    out = judgments_from_ai(_JudgeOut.model_validate(judge_answer(SimpleNamespace(user=user))), labels, items)
    go = out["Go or Java"].evidence[0]
    assert go.location == "Resume › Experience › Software Engineer, Acme Cloud | Mar 2021 – Present"
    assert go.quote.startswith("Built Go microservices")
    assert "Acme" not in user.split(resume_id(user, "Built Go microservices"))[1].split("\n")[0]  # model sees the line only


def test_the_taxonomy_overrides_the_models_coding_flag():
    answer = job_answer(required=[
        {"skill": "SQL", "alternatives": [], "quote": "solid SQL", "coding": False},  # wrongly false: kept
        {"skill": "Excel", "alternatives": [], "quote": "solid SQL", "coding": True},  # wrongly true: dropped
        {"skill": "English Proficiency", "alternatives": [], "quote": "solid SQL", "coding": False},
    ], preferred=[])
    job = job_from_ai(_JobOut.model_validate(answer), TITLE, POSTING)
    assert job.required_skills == ["SQL"]
    assert job.not_analysed == ["Excel", "English Proficiency"]

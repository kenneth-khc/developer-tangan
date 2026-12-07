"""The /api routes the web app (frontend/) calls: static data, async analysis with polling, health, the
`{"detail": ...}` error shape, demo/live jobs, and the rules fallback when every model fails."""

import json
import time

import pytest
from fastapi.testclient import TestClient
from pydantic import BaseModel

from app.db import Database
from app.llm import JsonRequest, JsonResult, LLMError
from app.llm.chain import Chain
from app.llm.client import LLM, LLMUnavailable
from app.main import app
from conftest import allow_all, mock_github

SERP = {"jobs_results": [{"title": "Junior ML Engineer", "company_name": "Data Sdn Bhd", "location": "Kuala Lumpur",
                          "description": "Python, pandas, FastAPI model serving with Docker."}]}


@pytest.fixture
def client(fake_llm, respx_mock):
    respx_mock.route(host="testserver").pass_through()
    with TestClient(app) as test_client:
        pipeline = app.state.pipeline
        pipeline.llm, pipeline.check_url = fake_llm, allow_all
        yield test_client


def wait(client, analysis_id: str) -> dict:
    deadline = time.time() + 10
    while time.time() < deadline:
        status = client.get(f"/api/analyze/{analysis_id}").json()
        if status["status"] in ("done", "error"):
            return status
        time.sleep(0.05)
    raise AssertionError(f"analysis did not finish: {status}")


def test_static_data(client):
    data = client.get("/api/static").json()
    assert {"platforms", "states", "niches", "events", "communities", "institutions", "rewards", "sample"} <= set(data)
    assert not {"assessments", "resources", "demo_jobs"} & set(data)
    assert not any(key.startswith("_") for key in data)
    assert data["niches"][0]["name"] == "AI / Machine learning"
    retired = {p["name"]: p for p in data["retired_platforms"]}
    assert "cylabacademy.org" in retired["picoCTF"]["hosts"] and "CTFtime" in retired["picoCTF"]["message"]


def test_analyze_validation_uses_detail_errors(client):
    r = client.post("/api/analyze", data={"profiles": " ", "job": "x"})
    assert r.status_code == 422 and "profile link or a resume" in r.json()["detail"]
    assert client.post("/api/analyze", data={"profiles": "https://github.com/a", "job": " "}).status_code == 422
    r = client.post("/api/analyze", data={"profiles": "https://github.com/a"})  # job missing entirely
    assert r.status_code == 422 and isinstance(r.json()["detail"], str)
    r = client.post("/api/analyze", data={"profiles": "https://github.com/a", "job": "ML"},
                    files={"resume": ("cv.doc", b"x", "application/msword")})
    assert r.status_code == 422 and "PDF, DOCX or TXT" in r.json()["detail"]
    r = client.get("/api/analyze/nope")
    assert r.status_code == 404 and r.json() == {"detail": "Analysis not found or expired."}
    # /v1 keeps its own error shape
    assert "error" in client.post("/v1/analyze/json", json={}).json()


def test_analyze_flow_with_polling(client, respx_mock, fake_llm):
    mock_github(respx_mock)
    response = client.post(
        "/api/analyze",
        data={"profiles": "https://github.com/aisyah-dev", "job": "Junior ML engineer", "location": "all"},
        files={"resume": ("cv.txt", b"Trained pandas models and shipped a FastAPI service for a client.", "text/plain")},
    )
    assert response.status_code == 202
    status = wait(client, response.json()["id"])
    assert status["status"] == "done", status
    assert [s["state"] for s in status["stages"]] == ["done"] * 7
    result = status["result"]
    assert {"title", "niche", "seniority", "skills", "projects", "resources", "jobs"} <= set(result)
    assert result["skills"][0]["evidence"] and result["projects"] and result["resources"]
    # no SERPAPI_KEY and no DATA_SOURCE: demo postings, ranked like live ones
    assert set(fake_llm.tasks) == {"understand", "assess", "projects", "rank_jobs"}
    assert result["jobs"] and any("sample data" in w for w in status["warnings"])


def test_demo_jobs_without_spending_serpapi(client, respx_mock):
    mock_github(respx_mock)
    serp = respx_mock.get("https://serpapi.com/search.json").respond(json=SERP)
    r = client.post("/api/analyze", data={"profiles": "https://github.com/aisyah-dev", "job": "ML engineer",
                                          "source": "demo"})
    status = wait(client, r.json()["id"])
    jobs = status["result"]["jobs"]
    assert jobs and all(j["via"] == "Sample data" for j in jobs) and not serp.called
    assert any("sample data" in w for w in status["warnings"])


def test_live_jobs_by_default_with_a_key(client, respx_mock):
    mock_github(respx_mock)
    serp = respx_mock.get("https://serpapi.com/search.json").respond(json=SERP)
    client.app.state.settings.serpapi_key = "k"
    try:
        r = client.post("/api/analyze", data={"profiles": "https://github.com/aisyah-dev", "job": "ML engineer",
                                              "location": "Online"})
        status = wait(client, r.json()["id"])
    finally:
        client.app.state.settings.serpapi_key = None
    assert status["result"]["jobs"][0]["company"] == "Data Sdn Bhd"
    assert serp.calls.last.request.url.params["ltype"] == "1"  # Online: remote postings only


def test_every_model_down_falls_back_to_rules(client, respx_mock):
    class Down:
        async def structured(self, *args, **kwargs):
            raise LLMUnavailable("groq rate limit reached; cloudflare: couldn't reach cloudflare")

    client.app.state.pipeline.llm = Down()
    mock_github(respx_mock)
    r = client.post("/api/analyze", data={
        "profiles": "https://github.com/aisyah-dev",
        "job": "Junior ML Engineer\nRequirements\n- Python and pandas\n- Docker\n- Kubernetes",
        "source": "demo",
    })
    status = wait(client, r.json()["id"])
    assert status["status"] == "done", status
    result = status["result"]
    assert any("rule-based matcher" in w for w in status["warnings"])
    assert result["title"] == "Junior ML Engineer" and result["niche"] == "AI / Machine learning"
    assert result["seniority"] == "entry"
    by_name = {s["name"]: s for s in result["skills"]}
    assert by_name["Python"]["tier"] >= 2 and by_name["Python"]["evidence"][0]["source"] == "GitHub"
    assert by_name["Kubernetes"]["tier"] == 1 and by_name["Kubernetes"]["coverage"] == "No matching evidence"
    assert result["jobs"] and result["resources"]


def test_rules_fallback_for_a_role_only_job(client):
    class Down:
        async def structured(self, *args, **kwargs):
            raise LLMUnavailable("every model failed")

    client.app.state.pipeline.llm = Down()
    r = client.post("/api/analyze", data={"job": "Junior Machine Learning Engineer", "source": "demo"},
                    files={"resume": ("cv.txt", b"Experience\nBuilt pandas pipelines in Python.", "text/plain")})
    result = wait(client, r.json()["id"])["result"]
    assert result["title"] == "Machine Learning Engineer" and result["seniority"] == "entry"
    assert result["skills"] and result["jobs"]


def test_health(client):
    health = client.get("/api/health").json()
    assert health["status"] == "ok" and health["data_source"] == "demo"
    assert health["serpapi_configured"] is False
    assert set(health["llm"]["providers"]) == {"understand", "assess", "projects", "rank_jobs"}


def test_seed_reloads_when_static_json_changes(db, monkeypatch, tmp_path):
    from app.seed import seed as seed_module

    source = json.loads(seed_module.STATIC_PATH.read_text())
    changed = tmp_path / "static.json"
    source["platforms"] = [{"name": "Only", "host": "only.example"}]
    changed.write_text(json.dumps(source))
    seed_module.seed(db)  # the real file
    assert db.get_static("platforms")[0]["name"] == "GitHub"
    monkeypatch.setattr(seed_module, "STATIC_PATH", changed)
    seed_module.seed(db)
    assert db.get_static("platforms") == [{"name": "Only", "host": "only.example"}]


# ---------- the pipeline's model client ----------

class Answer(BaseModel):
    value: int


class Counting:
    name, model = "fake", "m"

    def __init__(self, fail: bool = False):
        self.calls, self.fail = 0, fail

    async def complete_json(self, req: JsonRequest) -> JsonResult:
        self.calls += 1
        if self.fail:
            raise LLMError("fake is down", "unavailable")
        return JsonResult(req.schema(value=len(req.user)))


async def test_llm_cache_hits_on_identical_prompts_only(tmp_path):
    db = Database(tmp_path / "c.db")
    provider = Counting()
    llm = LLM({"assess": [provider]}, Chain(), db, ttl_hours=1)
    first = await llm.structured(Answer, "sys", "hello", task="assess")
    again = await llm.structured(Answer, "sys", "hello", task="assess")
    other = await llm.structured(Answer, "sys", "hello world", task="assess")
    hot = await llm.structured(Answer, "sys", "hello", temperature=0.8, task="assess")
    assert first == again == hot == Answer(value=5) and other.value == 11
    assert provider.calls == 3  # the temperature is part of the key


async def test_llm_falls_back_then_reports_unavailable(tmp_path):
    down, up = Counting(fail=True), Counting()
    llm = LLM({"assess": [down, up], "projects": [down]}, Chain(), None)
    assert (await llm.structured(Answer, "s", "abc", task="assess")).value == 3  # with_fallbacks reached `up`
    with pytest.raises(LLMUnavailable, match="resting"):  # `down` rests after failing; nothing else to try
        await llm.structured(Answer, "s", "abc", task="projects")
    with pytest.raises(LLMUnavailable, match="no AI model is configured"):
        await llm.structured(Answer, "s", "abc", task="rank_jobs")


def test_seeded_demo_jobs_cover_a_niche(db):
    from app.jobs.demo import demo_postings

    ml = demo_postings(db, "AI / Machine learning")
    assert ml and all(set(p) >= {"title", "company", "location", "description", "url"} for p in ml)
    assert demo_postings(db, "Game development")  # no seeded postings for it: all of them



def test_github_repos_for_the_deep_scan_picker(client, respx_mock):
    mock_github(respx_mock)
    body = client.get("/api/github/repos", params={"user": "https://github.com/aisyah-dev"}).json()
    assert [(r["name"], r["fork"], r["language"]) for r in body["repos"]] == [("ml-starter", False, "Python"),
                                                                              ("forked", True, "")]
    assert body["scan_limit"] == 6
    respx_mock.get("https://api.github.com/users/nobody-here").respond(404)
    missing = client.get("/api/github/repos", params={"user": "nobody-here"})
    assert missing.status_code == 404 and missing.json()["detail"] == "GitHub user not found"


def test_analyze_rejects_too_many_picked_repos(client):
    response = client.post("/api/analyze", data={"profiles": "https://github.com/aisyah-dev", "job": "ML engineer",
                                                 "repos": "\n".join(f"repo-{i}" for i in range(31))})
    assert response.status_code == 422 and "at most 30" in response.json()["detail"]

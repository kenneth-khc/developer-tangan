"""Stack Overflow, Codeforces, Hugging Face, Kaggle and GitLab parsers, with canned API responses
shaped like the real ones (checked against the live APIs on 2026-12-05)."""

from datetime import datetime, timedelta, timezone

import httpx
import pytest
from conftest import allow_all, router
from fastapi.testclient import TestClient

from app.main import Services, app, get_services
from app.parsers import ParserError
from app.parsers.codeforces import CodeforcesParser
from app.parsers.gitlab import GitLabParser
from app.parsers.huggingface import HuggingFaceParser
from app.parsers.kaggle import KaggleParser
from app.parsers.stackoverflow import StackOverflowParser

RECENT = (datetime.now(timezone.utc) - timedelta(days=30)).strftime("%Y-%m-%dT%H:%M:%S.000Z")

SO_USER = {"items": [{"display_name": "Ana", "reputation": 5120, "link": "https://stackoverflow.com/users/123/ana",
                      "badge_counts": {"gold": 1, "silver": 12, "bronze": 30}}]}
SO_TAGS = {"items": [
    {"tag_name": "python", "answer_count": 140, "answer_score": 620, "question_count": 3, "question_score": 9},
    {"tag_name": "pandas", "answer_count": 40, "answer_score": 95, "question_count": 0, "question_score": 0},
    {"tag_name": "python-3.x", "answer_count": 30, "answer_score": 50, "question_count": 0, "question_score": 0},
    {"tag_name": "docker", "answer_count": 0, "answer_score": 0, "question_count": 4, "question_score": 2},
    {"tag_name": "regex", "answer_count": 10, "answer_score": 40, "question_count": 0, "question_score": 0},
]}
CF_INFO = {"status": "OK", "result": [{"handle": "ana_cp", "rating": 1650, "maxRating": 1720, "rank": "expert"}]}
CF_STATUS = {"status": "OK", "result": [
    {"verdict": "OK", "programmingLanguage": "GNU C++17", "problem": {"contestId": 1, "index": "A", "name": "a", "rating": 800, "tags": ["greedy"]}},
    {"verdict": "OK", "programmingLanguage": "GNU C++17", "problem": {"contestId": 1, "index": "A", "name": "a", "rating": 800, "tags": ["greedy"]}},
    {"verdict": "OK", "programmingLanguage": "PyPy 3-64", "problem": {"contestId": 2, "index": "B", "name": "b", "rating": 1700, "tags": ["dp", "graphs"]}},
    {"verdict": "WRONG_ANSWER", "programmingLanguage": "Java 21", "problem": {"contestId": 3, "index": "C", "name": "c", "tags": ["math"]}},
]}
HF_MODELS = [{"id": "ana/sentiment-bert", "likes": 12, "downloads": 5400, "pipeline_tag": "text-classification",
              "library_name": "transformers", "tags": ["transformers", "pytorch", "bert", "text-classification"]}]
HF_SPACES = [{"id": "ana/demo", "likes": 3, "sdk": "gradio", "tags": ["gradio"]}]
HF_DATASETS = [{"id": "ana/reviews", "likes": 1, "downloads": 80, "tags": ["task_categories:text-classification"]}]
HF_OVERVIEW = {"numModels": 1, "numDatasets": 1, "numSpaces": 1, "numPapers": 0}
KAGGLE_KERNELS = [{"ref": "ana/titanic-xgboost", "title": "Titanic with XGBoost and Pandas", "totalVotes": 45,
                   "language": "python"}]
KAGGLE_DATASETS = [{"ref": "ana/kl-house-prices", "title": "KL House Prices", "totalVotes": 7}]
GL_USERS = [{"id": 7, "username": "ana", "web_url": "https://gitlab.com/ana"}]
GL_PROJECTS = [
    {"id": 70, "name": "thesis-sim", "description": "Robot simulation with ROS", "star_count": 4,
     "last_activity_at": RECENT, "topics": ["robotics"], "web_url": "https://gitlab.com/ana/thesis-sim",
     "forked_from_project": None, "archived": False},
    {"id": 71, "name": "forked-thing", "description": "", "star_count": 0, "last_activity_at": RECENT, "topics": [],
     "web_url": "", "forked_from_project": {"id": 1}, "archived": False},
]


def handler(request: httpx.Request) -> httpx.Response:
    host, path, q = request.url.host, request.url.path, request.url.params
    if host == "api.stackexchange.com":
        if path == "/2.3/users/123":
            return httpx.Response(200, json=SO_USER)
        if path == "/2.3/users/123/top-tags":
            return httpx.Response(200, json=SO_TAGS)
        return httpx.Response(200, json={"items": []})  # unknown user: empty items, not 404
    if host == "codeforces.com":
        if q.get("handles") == "ana_cp":
            return httpx.Response(200, json=CF_INFO)
        if q.get("handle") == "ana_cp":
            return httpx.Response(200, json=CF_STATUS)
        return httpx.Response(400, json={"status": "FAILED", "comment": "handles: User with handle x not found"})
    if host == "huggingface.co":
        if path == "/api/users/ana/overview":
            return httpx.Response(200, json=HF_OVERVIEW)
        author = q.get("author")
        data = {"/api/models": HF_MODELS, "/api/spaces": HF_SPACES, "/api/datasets": HF_DATASETS}.get(path)
        if data is not None:
            return httpx.Response(200, json=data if author == "ana" else [])
        return httpx.Response(404)
    if host == "www.kaggle.com":
        if not request.headers.get("authorization", "").startswith("Basic "):
            return httpx.Response(401, json={"code": 401, "message": "Unauthenticated"})
        if path == "/api/v1/kernels/list":
            return httpx.Response(200, json=KAGGLE_KERNELS if q.get("user") == "ana" else [])
        if path == "/api/v1/datasets/list":
            return httpx.Response(200, json=KAGGLE_DATASETS if q.get("user") == "ana" else [])
    if host == "gitlab.com":
        if path == "/api/v4/users":
            return httpx.Response(200, json=GL_USERS if q.get("username") == "ana" else [])
        if path == "/api/v4/users/7/projects":
            return httpx.Response(200, json=GL_PROJECTS)
        if path == "/api/v4/projects/70/languages":
            return httpx.Response(200, json={"Python": 71.5, "C++": 28.5})
    return httpx.Response(404)


@pytest.fixture
def client_http():
    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


def strongest(profile, skill):
    return max(profile.skills[skill], key=lambda e: e.weight)


async def test_stackoverflow(client_http):
    p = await StackOverflowParser(client_http).parse("https://stackoverflow.com/users/123/ana")
    assert p.identifier == "Ana" and p.stats["reputation"] == 5120
    py = strongest(p, "Python")
    assert py.kind == "answers" and py.weight > 0.9 and "score 620" in py.detail  # python + python-3.x merged
    assert strongest(p, "Pandas").kind == "answers"
    assert strongest(p, "Docker").kind == "mention"  # only asked questions
    assert "regex" in p.stats["top_tags"]  # not a taxonomy skill, but still shown
    with pytest.raises(ParserError, match="aren't unique"):
        await StackOverflowParser(client_http).parse("Ana")
    with pytest.raises(ParserError) as e:
        await StackOverflowParser(client_http).parse("999")
    assert e.value.status == 404


async def test_codeforces(client_http):
    p = await CodeforcesParser(client_http).parse("https://codeforces.com/profile/ana_cp")
    algo = strongest(p, "Algorithms")
    assert algo.kind == "competition" and algo.weight == 0.8  # max rating 1720 → expert band
    assert p.stats["problems_solved"] == 2 and p.stats["hardest_solved"] == 1700  # duplicate AC counted once
    assert {"C++", "Python"} <= set(p.skills) and "Java" not in p.skills  # wrong answers don't count
    with pytest.raises(ParserError) as e:
        await CodeforcesParser(client_http).parse("nobody")
    assert e.value.status == 404


async def test_huggingface(client_http):
    p = await HuggingFaceParser(client_http).parse("https://huggingface.co/ana")
    assert {"NLP", "PyTorch", "Hugging Face", "Python"} <= set(p.skills)  # task, library, Space SDK
    assert strongest(p, "NLP").kind == "code"
    assert [pr.name for pr in p.projects][0] == "sentiment-bert (model)"
    assert p.stats["total_downloads"] == 5400
    with pytest.raises(ParserError) as e:
        await HuggingFaceParser(client_http).parse("ghost")
    assert e.value.status == 404


async def test_kaggle_needs_credentials(client_http, monkeypatch):
    monkeypatch.delenv("KAGGLE_USERNAME", raising=False)
    monkeypatch.delenv("KAGGLE_KEY", raising=False)
    with pytest.raises(ParserError) as e:
        await KaggleParser(client_http).parse("ana")
    assert e.value.status == 503 and "KAGGLE_KEY" in str(e.value)

    monkeypatch.setenv("KAGGLE_USERNAME", "server")
    monkeypatch.setenv("KAGGLE_KEY", "secret")
    p = await KaggleParser(client_http).parse("https://www.kaggle.com/ana")
    assert {"Gradient Boosting", "Pandas", "Python", "Jupyter"} <= set(p.skills)
    assert strongest(p, "Gradient Boosting").kind == "code"
    assert p.stats == {"notebooks": 1, "datasets": 1, "total_votes": 45}


async def test_gitlab(client_http):
    p = await GitLabParser(client_http).parse("gitlab.com/ana")
    assert {"Python", "C++", "ROS", "Robotics"} <= set(p.skills)
    assert [pr.name for pr in p.projects] == ["thesis-sim"]  # fork skipped
    assert "72% of code" in strongest(p, "Python").detail
    with pytest.raises(ParserError) as e:
        await GitLabParser(client_http).parse("nobody")
    assert e.value.status == 404


def test_handles_accept_links_and_reject_other_sites(client_http):
    import asyncio
    with pytest.raises(ParserError, match="Not a GitLab profile link"):
        asyncio.run(GitLabParser(client_http).parse("https://github.com/ana"))


# ---------- through the API ----------

@pytest.fixture
def api(monkeypatch):
    monkeypatch.setenv("KAGGLE_USERNAME", "server")
    monkeypatch.setenv("KAGGLE_KEY", "secret")
    base = router()

    def both(request):
        r = handler(request)
        return base(request) if r.status_code == 404 and request.url.host not in ("huggingface.co",) else r

    services = Services(httpx.AsyncClient(transport=httpx.MockTransport(both)))
    services.website.check_url = allow_all
    app.dependency_overrides[get_services] = lambda: services
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


JOB = {"title": "Machine Learning Intern",
       "description": "Requirements\n- Python and Pandas\n- NLP with PyTorch or TensorFlow\n- Algorithms\n"
                      "Nice to have\n- Docker, Gradient Boosting"}


def test_analyze_with_all_platforms(api):
    body = {"job": JOB, "stackoverflow_user": "123", "codeforces_handle": "ana_cp", "huggingface_username": "ana",
            "kaggle_username": "ana", "gitlab_username": "ana"}
    r = api.post("/v1/analyze/json", json=body)
    assert r.status_code == 200, r.text
    rep = r.json()
    assert {s.split(":")[0] for s in rep["profile"]["sources"]} == {"stackoverflow", "codeforces", "huggingface",
                                                                   "kaggle", "gitlab"}
    assert rep["verdict"] == "strong fit"
    n = rep["narrative"]
    assert "Stack Overflow" in n["summary"] and "Codeforces (ana_cp)" in n["summary"]
    assert "Stack Overflow answers" in n["strengths"] or "Codeforces" in n["strengths"]

    # the same through the form endpoint
    form = api.post("/v1/analyze", data={"job_title": JOB["title"], "job_description": JOB["description"],
                                         "codeforces_handle": "https://codeforces.com/profile/ana_cp"})
    assert form.status_code == 200, form.text
    assert form.json()["profile"]["sources"] == ["codeforces:ana_cp"]


def test_health_lists_sources_and_config(api):
    h = api.get("/health").json()
    assert {"github", "gitlab", "stackoverflow", "codeforces", "huggingface", "kaggle"} <= set(h["sources"])
    assert h["configured"]["kaggle"] is True

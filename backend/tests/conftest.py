import json
import os
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx
import pytest

# Tests never touch the developer's database or .env-configured services.
os.environ["NO_DOTENV"] = "1"
os.environ["DB_PATH"] = ":memory:"
for _var in ("SERPAPI_KEY", "DATA_SOURCE", "CORS_ORIGINS"):
    os.environ.pop(_var, None)

FIXTURES = Path(__file__).parent / "fixtures"
NOW = datetime.now(timezone.utc)


def iso(days_ago: int) -> str:
    return (NOW - timedelta(days=days_ago)).strftime("%Y-%m-%dT%H:%M:%SZ")


GITHUB_USER = {
    "login": "alexr", "bio": "Distributed systems nerd. Go & Rust.", "blog": "alexr.dev",
    "public_repos": 4, "followers": 12, "created_at": iso(2000),
}
GITHUB_REPOS = [
    {"name": "kvstore", "full_name": "alexr/kvstore", "fork": False, "archived": False, "stargazers_count": 120,
     "pushed_at": iso(20), "size": 900, "language": "Rust", "topics": ["raft", "distributed-systems"],
     "description": "Distributed key-value store using Raft", "html_url": "https://github.com/alexr/kvstore"},
    {"name": "gateway", "full_name": "alexr/gateway", "fork": False, "archived": False, "stargazers_count": 3,
     "pushed_at": iso(100), "size": 300, "language": "Go", "topics": ["grpc"],
     "description": "Tiny API gateway", "html_url": "https://github.com/alexr/gateway"},
    {"name": "dotfiles", "full_name": "alexr/dotfiles", "fork": False, "archived": False, "stargazers_count": 0,
     "pushed_at": iso(1500), "size": 10, "language": "Shell", "topics": [],
     "description": None, "html_url": "https://github.com/alexr/dotfiles"},
    {"name": "react", "full_name": "alexr/react", "fork": True, "archived": False, "stargazers_count": 0,
     "pushed_at": iso(5), "size": 50000, "language": "JavaScript", "topics": [],
     "description": "Fork of React", "html_url": "https://github.com/alexr/react"},
]
GITHUB_LANGS = {
    "alexr/kvstore": {"Rust": 90000, "Dockerfile": 2000},
    "alexr/gateway": {"Go": 50000, "Python": 8000},
    "alexr/dotfiles": {"Shell": 3000},
}
GITHUB_READMES = {"alexr/kvstore": "# kvstore\nA Raft-based KV store. Deployed with Docker and Kubernetes. Tested with Jepsen."}


def github_handler(request: httpx.Request, calls: list | None = None) -> httpx.Response:
    if calls is not None:
        calls.append(request.url.path)
    path = request.url.path
    if path == "/users/alexr":
        return httpx.Response(200, json=GITHUB_USER)
    if path == "/users/alexr/repos":
        return httpx.Response(200, json=GITHUB_REPOS)
    if path.endswith("/languages"):
        name = path.removeprefix("/repos/").removesuffix("/languages")
        return httpx.Response(200, json=GITHUB_LANGS.get(name, {}))
    if path.endswith("/readme"):
        name = path.removeprefix("/repos/").removesuffix("/readme")
        if name in GITHUB_READMES:
            return httpx.Response(200, text=GITHUB_READMES[name])
        return httpx.Response(404, json={"message": "Not Found"})
    if path == "/users/ratelimited":
        return httpx.Response(403, headers={"x-ratelimit-remaining": "0", "x-ratelimit-reset": "1700000000"})
    return httpx.Response(404, json={"message": "Not Found"})


PORTFOLIO_HTML = """<html><head><title>Alex Rivera</title>
<meta name="description" content="Backend engineer writing about Go, Kafka and distributed systems"></head>
<body><nav>Home Blog</nav><main><h1>Hi, I'm Alex</h1>
<p>I write about Go, Kafka and distributed systems. Lately: gRPC and Kafka internals. Kafka again.</p>
<a href="https://github.com/alexr">GitHub</a> <a href="https://www.linkedin.com/in/alexr/">LinkedIn</a>
<a href="https://github.com/features">not a user</a>
</main><script>var react = "React";</script></body></html>"""


def site_handler(request: httpx.Request) -> httpx.Response:
    host, path = request.url.host, request.url.path
    if host == "alexr.dev" and path == "/":
        return httpx.Response(200, html=PORTFOLIO_HTML)
    if host == "old.alexr.dev":
        return httpx.Response(301, headers={"location": "https://alexr.dev/"})
    if host == "evil.example":
        return httpx.Response(302, headers={"location": "http://169.254.169.254/latest/meta-data/"})
    if host == "files.example":
        return httpx.Response(200, content=b"\x89PNG...", headers={"content-type": "image/png"})
    return httpx.Response(404)


def router(calls: list | None = None):
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "api.github.com":
            return github_handler(request, calls)
        return site_handler(request)
    return handler


@pytest.fixture
def mock_client():
    calls: list[str] = []
    client = httpx.AsyncClient(transport=httpx.MockTransport(router(calls)))
    client.calls = calls
    return client


async def allow_all(url: str) -> None:
    """Stand-in for the SSRF check in tests that use fake hostnames, except the metadata IP."""
    from app.parsers import ParserError
    if "169.254." in url or "localhost" in url:
        raise ParserError(f"URL resolves to a non-public address: {url}", 400)


@pytest.fixture
def resume_text() -> str:
    return (FIXTURES / "resume_backend.txt").read_text()


@pytest.fixture
def job_text() -> str:
    return (FIXTURES / "job_backend.txt").read_text()


def dump(obj) -> str:
    return json.dumps(obj.model_dump() if hasattr(obj, "model_dump") else obj, indent=2, default=str)


# ---------- the /api pipeline (ported from the old Ollama backend) ----------

from app.config import Settings  # noqa: E402
from app.db import Database  # noqa: E402
from app.pipeline.llm_schemas import (  # noqa: E402
    Citation,
    JobJudgement,
    JobJudgements,
    JobUnderstanding,
    ProjectIdea,
    ProjectIdeas,
    Requirement,
    SkillJudgement,
    SkillJudgements,
)
from app.seed.seed import seed  # noqa: E402


class FakeLLM:
    """Deterministic stand-in for the model chain. Cites the first retrieved chunk of each requirement plus a bogus
    id (which the pipeline must drop), so tests exercise the grounding rules."""

    def __init__(self):
        self.calls: list[str] = []
        self.temperatures: dict[str, float] = {}
        self.tasks: list[str] = []

    async def structured(self, schema, system, user, temperature=0.0, *, task=None):
        self.calls.append(schema.__name__)
        self.tasks.append(task)
        self.temperatures[schema.__name__] = temperature
        if schema is JobUnderstanding:
            return JobUnderstanding(
                title="Machine Learning Engineer",
                niche="ai/machine learning",  # not exact: pipeline must snap it to a seeded niche
                seniority="entry",
                requirements=[
                    Requirement(name="Python", requirement="Write maintainable Python", level="core",
                                keywords=["python", "pandas", "pytest"]),
                    Requirement(name="Model deployment", requirement="Serve a model behind an API", level="core",
                                keywords=["fastapi", "docker", "api", "deploy"]),
                    Requirement(name="Embedded Rust", requirement="Write firmware in Rust", level="specialised",
                                keywords=["rust", "embedded", "firmware"]),
                    Requirement(name="python", requirement="duplicate", level="core", keywords=["python"]),
                ],
            )
        if schema is SkillJudgements:
            skills = []
            for block in re.split(r"(?=## Requirement \d+: )", user):
                header = re.match(r"## Requirement (\d+): ", block)
                if not header:
                    continue
                ids = re.findall(r"\[(c\d+)\]", block)
                citations = [Citation(chunk_id="c999", note="hallucinated")]
                if ids:
                    citations.insert(0, Citation(chunk_id=ids[0], note="Shows this skill."))
                    citations.append(Citation(chunk_id=ids[0], note="duplicate cite"))
                skills.append(SkillJudgement(
                    number=int(header.group(1)), tier=3, coverage="Covered", citations=citations,
                    next_steps=["Evaluation with numbers: add a metrics table to your README", "  "]))
            return SkillJudgements(skills=skills)
        if schema is ProjectIdeas:
            return ProjectIdeas(projects=[
                ProjectIdea(title="ml-starter", tags=["Python"], duration="1 week", description="dup",
                            steps=["a", "b", "c"]),
                ProjectIdea(title="Rust sensor firmware with CI", tags=["embedded rust", "Made Up"],
                            duration="2–3 weeks", description="Firmware project.", steps=["one", "two", "three"]),
                ProjectIdea(title="Malay sentiment API", tags=["Nope"], duration="2 weeks",
                            description="Serve a model.", steps=["x", "y", "z"]),
            ])
        if schema is JobJudgements:
            return JobJudgements(
                jobs=[JobJudgement(index=0, tier=3), JobJudgement(index=1, tier=1), JobJudgement(index=42, tier=3)])
        raise AssertionError(f"unexpected schema {schema}")


@pytest.fixture
def settings(tmp_path) -> Settings:
    return Settings(_env_file=None, db_path=tmp_path / "test.db", serpapi_key=None, data_source=None,
                    kaggle_api_token=None, kaggle_username=None, kaggle_key=None, github_token=None)


@pytest.fixture
def db(settings):
    database = Database(settings.db_path)
    seed(database)
    yield database
    database.close()


@pytest.fixture
def fake_llm() -> FakeLLM:
    return FakeLLM()


def mock_github(respx_mock, user: str = "aisyah-dev") -> None:
    api = "https://api.github.com"
    respx_mock.get(f"{api}/users/{user}").respond(json={
        "login": user, "name": "Aisyah", "bio": "ML student", "public_repos": 2, "followers": 3,
        "html_url": f"https://github.com/{user}", "created_at": iso(900)})
    respx_mock.get(f"{api}/users/{user}/repos").respond(json=[
        {"name": "ml-starter", "full_name": f"{user}/ml-starter", "html_url": f"https://github.com/{user}/ml-starter",
         "description": "Pandas feature engineering and pytest suite", "language": "Python", "topics": ["pandas"],
         "stargazers_count": 5, "pushed_at": iso(30), "size": 400, "fork": False, "archived": False},
        {"name": "forked", "full_name": f"{user}/forked", "html_url": "x", "fork": True},
    ])
    respx_mock.get(f"{api}/repos/{user}/ml-starter/languages").respond(json={"Python": 9000, "Dockerfile": 300})
    respx_mock.get(f"{api}/repos/{user}/ml-starter/readme").respond(
        text="# ml-starter\nTyped Python functions with pandas transformations. Tested with pytest. "
             "A FastAPI endpoint serves predictions from a Docker container.")


SERVE_PY = '''"""Serve the pandas model over HTTP."""
from fastapi import FastAPI
import pandas as pd

app = FastAPI()


@app.post("/predict")
def predict(rows: list[dict]) -> list[float]:
    frame = pd.DataFrame(rows)
    return model.predict(frame).tolist()
'''


def mock_github_code(respx_mock, user: str = "aisyah-dev") -> None:
    """ml-starter's file tree and raw files, for a deep scan on top of mock_github()."""
    respx_mock.get(f"https://api.github.com/repos/{user}/ml-starter/git/trees/main?recursive=1").respond(json={"tree": [
        {"type": "blob", "path": "app/serve.py", "size": len(SERVE_PY)},
        {"type": "blob", "path": "Dockerfile", "size": 80},
        {"type": "blob", "path": "node_modules/left-pad/index.js", "size": 500},
        {"type": "blob", "path": "app/__init__.py", "size": 0},
        {"type": "tree", "path": "app"},
    ]})
    raw = f"https://raw.githubusercontent.com/{user}/ml-starter/main"
    respx_mock.get(f"{raw}/app/serve.py").respond(text=SERVE_PY)
    respx_mock.get(f"{raw}/Dockerfile").respond(text="FROM python:3.12-slim\nRUN pip install fastapi pandas\n")

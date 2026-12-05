import httpx
import pytest

from app.scrapers.base import ScrapeContext, ScrapeError
from app.scrapers.codeforces import CodeforcesScraper
from app.scrapers.generic import GenericScraper
from app.scrapers.github import GitHubScraper
from app.scrapers.kaggle import KaggleScraper
from app.scrapers.registry import is_blocked, retired_platform, scraper_for
from app.scrapers.resume import parse_resume
from tests.conftest import mock_github


@pytest.fixture
async def ctx(settings):
    async with httpx.AsyncClient() as client:
        yield ScrapeContext(client=client, settings=settings)


def test_registry_routing():
    assert scraper_for("https://github.com/someone").name == "GitHub"
    assert scraper_for("https://www.kaggle.com/someone").name == "Kaggle"
    assert scraper_for("https://huggingface.co/spaces/a/b").name == "Hugging Face"
    assert scraper_for("https://ctftime.org/team/123").name == "CTFtime"
    assert retired_platform("https://play.picoctf.org/users/x")["name"] == "picoCTF"
    assert retired_platform("https://learn.cylabacademy.org/u/x")["name"] == "picoCTF"
    assert retired_platform("https://github.com/x") is None
    assert scraper_for("https://someone.itch.io").name == "itch.io"
    assert scraper_for("https://example.com/me").name == "Web"
    assert is_blocked("https://www.linkedin.com/in/someone")
    assert not is_blocked("https://github.com/linkedin")


async def test_github_profile_readme_only_when_code_evidence_off(respx_mock, ctx):
    ctx.settings.code_evidence = False
    mock_github(respx_mock)
    docs = await GitHubScraper().fetch("https://github.com/aisyah-dev", ctx)
    assert [d.kind for d in docs] == ["profile", "repo"]
    assert "A FastAPI endpoint" in docs[1].text and "1 test files, Docker" in docs[1].text


async def test_github_profile_with_code_evidence(respx_mock, ctx):
    ctx.settings.code_evidence = True
    mock_github(respx_mock)
    docs = await GitHubScraper().fetch("https://github.com/aisyah-dev", ctx)
    assert [(d.kind, d.title) for d in docs] == [  # fork skipped; tests and node_modules not read
        ("profile", "github.com/aisyah-dev"),
        ("repo", "ml-starter"),
        ("config", "ml-starter/Dockerfile"),
        ("code", "ml-starter/src/features.py"),
    ]
    repo, config, code = docs[1:]
    assert repo.url == "https://github.com/aisyah-dev/ml-starter"
    assert "FastAPI" in repo.text and "1 test files, Docker" in repo.text
    assert "fastapi uvicorn" in config.text
    assert code.url == "https://github.com/aisyah-dev/ml-starter/blob/main/src/features.py"
    assert "def add_ratios" in code.text


async def test_github_falls_back_to_readme_when_tree_unavailable(respx_mock, ctx):
    mock_github(respx_mock)
    api = "https://api.github.com/repos/aisyah-dev/ml-starter"
    respx_mock.get(f"{api}/git/trees/main").respond(status_code=409)  # e.g. an empty repository
    respx_mock.get(f"{api}/languages").respond(json={"Python": 1000})
    respx_mock.get(f"{api}/readme").respond(text="# ml-starter\nA FastAPI service.")
    docs = await GitHubScraper().fetch("https://github.com/aisyah-dev", ctx)
    assert [d.kind for d in docs] == ["profile", "repo"] and "A FastAPI service" in docs[1].text


async def test_github_rate_limit_is_scrape_error(respx_mock, ctx):
    respx_mock.get("https://api.github.com/users/x").respond(403)
    respx_mock.get("https://api.github.com/users/x/repos").respond(403)
    with pytest.raises(ScrapeError, match="rate limited"):
        await GitHubScraper().fetch("https://github.com/x", ctx)


async def test_codeforces(respx_mock, ctx):
    respx_mock.get("https://codeforces.com/api/user.info").respond(
        json={"status": "OK", "result": [{"handle": "h", "rating": 1500, "maxRating": 1600, "rank": "specialist"}]}
    )
    respx_mock.get("https://codeforces.com/api/user.status").respond(
        json={
            "status": "OK",
            "result": [
                {
                    "verdict": "OK",
                    "programmingLanguage": "C++17",
                    "problem": {"contestId": 1, "index": "A", "rating": 800, "tags": ["greedy", "math"]},
                },
                {"verdict": "WRONG_ANSWER", "problem": {"contestId": 1, "index": "B", "tags": ["dp"]}},
            ],
        }
    )
    docs = await CodeforcesScraper().fetch("https://codeforces.com/profile/h", ctx)
    assert "Solved 1 distinct problems" in docs[0].text and "greedy" in docs[0].text and "dp" not in docs[0].text


async def test_generic_page_and_empty_page(respx_mock, ctx):
    body = (
        "<html><title>My CTF writeups</title><body><article>"
        + "<p>Solved a heap exploitation challenge using pwntools and gdb.</p>" * 10
        + "</article></body></html>"
    )
    respx_mock.get("https://ctftime.org/team/1").respond(html=body)
    docs = await GenericScraper("CTFtime").fetch("https://ctftime.org/team/1", ctx)
    assert docs[0].title == "My CTF writeups" and "pwntools" in docs[0].text

    respx_mock.get("https://example.com/spa").respond(html="<html><body><div id=root></div></body></html>")
    with pytest.raises(ScrapeError, match="PLAYWRIGHT_ENABLED"):
        await GenericScraper().fetch("https://example.com/spa", ctx)


async def test_kaggle_without_credentials_falls_back_to_generic(respx_mock, ctx):
    respx_mock.get("https://www.kaggle.com/someone").respond(html="<html><body></body></html>")
    with pytest.raises(ScrapeError, match="could not read"):
        await KaggleScraper().fetch("https://www.kaggle.com/someone", ctx)


def test_resume_txt_and_rejects():
    doc = parse_resume("cv.txt", b"Built a FastAPI service and trained pandas models for a retail client.")
    assert doc.source == "Resume" and "FastAPI" in doc.text
    with pytest.raises(ScrapeError):
        parse_resume("cv.docx", b"whatever")
    with pytest.raises(ScrapeError):
        parse_resume("cv.txt", b"short")


PINNED_HTML = """
<ol><li><div class="pinned-item-list-item-content"><span><a href="/{a}" class="Link"><span class="repo">x</span></a>
</span></div></li>
<li><div class="pinned-item-list-item-content"><span><a href="/{b}" class="Link"><span class="repo">y</span></a>
</span></div></li></ol>
"""


async def test_github_uses_pinned_repos_from_profile_page(respx_mock, ctx):
    """Without a token, pins come from the public profile page; a pinned org repo gets its own metadata call."""
    mock_github(respx_mock)
    api = "https://api.github.com"
    respx_mock.get("https://github.com/aisyah-dev").respond(
        text=PINNED_HTML.format(a="some-org/team-app", b="aisyah-dev/ml-starter")
    )
    respx_mock.get(f"{api}/repos/some-org/team-app").respond(
        json={"name": "team-app", "full_name": "some-org/team-app", "html_url": "https://github.com/some-org/team-app"}
    )
    respx_mock.get(f"{api}/repos/some-org/team-app/languages").respond(json={"Go": 10})
    respx_mock.get(f"{api}/repos/some-org/team-app/readme").respond(status_code=404)
    docs = await GitHubScraper().fetch("https://github.com/aisyah-dev", ctx)
    repos = [d.title for d in docs if d.kind in ("profile", "repo")]
    assert repos == ["github.com/aisyah-dev", "team-app", "ml-starter"]  # pinned order
    assert "Pinned: team-app, ml-starter" in docs[0].text


async def test_github_pinned_via_graphql_with_token(respx_mock, ctx):
    ctx.settings.github_token = "t"
    mock_github(respx_mock)
    route = respx_mock.post("https://api.github.com/graphql").respond(
        json={"data": {"user": {"pinnedItems": {"nodes": [{"nameWithOwner": "aisyah-dev/ml-starter"}]}}}}
    )
    docs = await GitHubScraper().fetch("https://github.com/aisyah-dev", ctx)
    assert route.called and [d.title for d in docs if d.kind in ("profile", "repo")] == [
        "github.com/aisyah-dev",
        "ml-starter",
    ]
    assert route.calls.last.request.headers["Authorization"] == "Bearer t"


async def test_github_without_pins_falls_back_to_top_repos(respx_mock, ctx):
    mock_github(respx_mock)
    respx_mock.get("https://github.com/aisyah-dev").respond(text="<html>no pins</html>")
    docs = await GitHubScraper().fetch("https://github.com/aisyah-dev", ctx)
    assert [d.title for d in docs if d.kind in ("profile", "repo")] == ["github.com/aisyah-dev", "ml-starter"]

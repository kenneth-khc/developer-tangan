"""Reading the frontend's links for the /api pipeline: routing, the generic page reader, LeetCode, Kaggle's newer
token, parser output → documents, SerpAPI posting cleanup and retrieval balance (ported from the old Ollama backend)."""

import httpx
import pytest

from app.config import Settings
from app.jobs.niche import classify_niche
from app.jobs.serpapi import clean_description, normalize
from app.parsers.github import GitHubParser
from app.parsers.resume import parse_resume
from app.pipeline.documents import dedupe_documents, profile_documents
from app.pipeline.pipeline import CLAIM_KINDS, code_snippet, diverse_top
from app.rag.bm25 import tokenize
from app.rag.chunker import Chunk
from app.scrapers.base import Document, ScrapeContext, ScrapeError
from app.scrapers.generic import read_page
from app.scrapers.leetcode import LeetCodeScraper
from app.scrapers.registry import route_urls
from conftest import allow_all, router


@pytest.fixture
def ctx():
    client = httpx.AsyncClient()
    return ScrapeContext(client=client, settings=Settings(_env_file=None), check_url=allow_all)


def test_routing():
    r = route_urls([
        "https://github.com/octocat", "https://github.com/torvalds", "https://www.kaggle.com/aisyahr",
        "https://huggingface.co/aisyah-dev", "https://stackoverflow.com/users/22656/jon-skeet",
        "https://ctftime.org/team/1", "https://leetcode.com/u/bob/", "https://www.linkedin.com/in/x",
        "https://play.picoctf.org/users/x", "not a link", "https://github.com/octocat/hello-world",
        "https://github.com/octocat",  # an exact duplicate is ignored silently
    ])
    assert r.handles == {"github": "https://github.com/octocat", "kaggle": "https://www.kaggle.com/aisyahr",
                         "huggingface": "https://huggingface.co/aisyah-dev",
                         "stackoverflow": "https://stackoverflow.com/users/22656/jon-skeet"}
    assert r.leetcode == ["https://leetcode.com/u/bob/"] and r.pages == ["https://ctftime.org/team/1"]
    w = " | ".join(r.warnings)
    assert "Only one GitHub profile" in w and "linkedin.com: that site does not allow scraping" in w
    assert "picoCTF moved to CyLab" in w and "“not a link”: not a link" in w and "hello-world" in w
    assert len(route_urls([f"https://example.com/{i}" for i in range(20)]).pages) == 12


async def test_generic_page_and_empty_page(respx_mock, ctx):
    body = ("<html><title>My CTF writeups</title><body><article>"
            + "<p>Solved a heap exploitation challenge using pwntools, gdb and Python.</p>" * 10
            + "</article></body></html>")
    respx_mock.get("https://ctftime.org/team/1").respond(html=body)
    doc, profile = await read_page("https://ctftime.org/team/1", ctx)
    assert (doc.source, doc.kind, doc.title) == ("CTFtime", "stats", "My CTF writeups") and "pwntools" in doc.text
    assert "Python" in profile.skills  # the same page feeds the rules fallback

    respx_mock.get("https://example.com/spa").respond(html="<html><body><div id=root></div></body></html>")
    with pytest.raises(ScrapeError, match="JavaScript"):
        await read_page("https://example.com/spa", ctx)


async def test_generic_page_is_ssrf_checked(respx_mock):
    client = httpx.AsyncClient(transport=httpx.MockTransport(router()))
    ctx = ScrapeContext(client=client, settings=Settings(_env_file=None), check_url=allow_all)
    with pytest.raises(ScrapeError, match="non-public"):  # redirects to the cloud metadata address
        await read_page("https://evil.example/", ctx)


async def test_leetcode(respx_mock, ctx):
    respx_mock.post("https://leetcode.com/graphql").respond(json={"data": {"matchedUser": {
        "username": "bob", "profile": {"ranking": 1234, "skillTags": ["dp"], "aboutMe": ""},
        "submitStatsGlobal": {"acSubmissionNum": [{"difficulty": "All", "count": 300},
                                                  {"difficulty": "Hard", "count": 20}]},
        "languageProblemCount": [{"languageName": "Python3", "problemsSolved": 250}],
        "tagProblemCounts": {"advanced": [{"tagName": "Dynamic Programming", "problemsSolved": 40}]},
    }}})
    [doc] = await LeetCodeScraper().fetch("https://leetcode.com/u/bob/", ctx)
    assert doc.kind == "stats" and "300 total" in doc.text and "Dynamic Programming (40)" in doc.text
    respx_mock.post("https://leetcode.com/graphql").respond(json={"data": {"matchedUser": None}})
    with pytest.raises(ScrapeError, match="not found"):
        await LeetCodeScraper().fetch("https://leetcode.com/u/ghost/", ctx)


async def test_kaggle_api_token_is_a_bearer_token(respx_mock, monkeypatch):
    from app.parsers.kaggle import KaggleParser

    monkeypatch.setenv("KAGGLE_API_TOKEN", "KGAT_x")
    kernels = respx_mock.get("https://www.kaggle.com/api/v1/kernels/list").respond(json=[])
    respx_mock.get("https://www.kaggle.com/api/v1/datasets/list").respond(json=[])
    await KaggleParser(httpx.AsyncClient()).parse("https://www.kaggle.com/aisyahr")
    assert kernels.calls.last.request.headers["authorization"] == "Bearer KGAT_x"


async def test_profile_documents_separate_proof_from_claims():
    client = httpx.AsyncClient(transport=httpx.MockTransport(router()))
    part = await GitHubParser(client).parse("alexr")
    docs = profile_documents(part)
    kinds = {(d.kind, d.title) for d in docs}
    assert ("repo", "kvstore") in kinds and ("repo-stats", "kvstore") in kinds  # README (claim) + stats (proof)
    stats = next(d for d in docs if d.kind == "repo-stats" and d.title == "kvstore")
    assert "Rust" in stats.text and "98% of code" in stats.text
    assert "Kubernetes" not in stats.text  # only *mentioned* in the README: that stays a claim
    assert "repo" in CLAIM_KINDS and "repo-stats" not in CLAIM_KINDS
    assert len(dedupe_documents(docs + docs)) == len(docs)  # same kind + URL once; README and stats both kept


def test_resume_documents_hide_contact_details():
    resume = parse_resume(
        b"Aisyah Rahman\naisyah@example.com | +60 12-345 6789\n"
        b"Experience\nData Intern, Rimba Analytics\n- Built a pandas pipeline; reach me at aisyah@example.com\n",
        "cv.txt")
    docs = profile_documents(resume)
    text = "\n".join(d.text for d in docs)
    assert "Aisyah Rahman" not in text and "aisyah@example.com" not in text and "345 6789" not in text
    assert "pandas pipeline" in text and all(d.kind == "resume" and d.url == "" for d in docs)


def test_classify_niche():
    assert classify_niche("Senior SOC Analyst") == "Cybersecurity"
    assert classify_niche("MLOps Engineer") == "AI / Machine learning"
    assert classify_niche("Unity Gameplay Programmer") == "Game development"
    assert classify_niche("Accountant", "Prepare monthly ledgers") is None


def test_clean_description_recovers_flattened_structure():
    flattened = (
        "Key ResponsibilitiesDevelop and maintain apps.Understand customer requirements.Design and test systems."
        "\n\nPython DeveloperJob Location: PuchongEmployment Type: Full-time PreferredJob DescriptionWe hire."
        "\nEducation & ExperienceDegree in computing or related field3+ years with Node.js and Python 3.10."
        "Strong JavaScript."
    )
    cleaned = clean_description(flattened)
    assert cleaned.split("\n") == [
        "Key Responsibilities", "• Develop and maintain apps", "• Understand customer requirements",
        "• Design and test systems", "", "Python Developer", "Job Location: Puchong",
        "Employment Type: Full-time Preferred", "Job Description", "We hire.", "Education & Experience",
        "• Degree in computing or related field", "• 3+ years with Node.js and Python 3.10", "• Strong JavaScript",
    ]
    assert clean_description(cleaned) == cleaned  # idempotent, so cached postings can be re-cleaned


def test_normalize_posting():
    posting = normalize({
        "title": "Dev", "company_name": "Co", "description": "x",
        "job_highlights": [{"title": "Qualifications", "items": ["Python"]}, {"title": "Empty", "items": []}],
        "detected_extensions": {"schedule_type": "Full-time", "posted_at": "3 days ago", "work_from_home": True},
        "via": "via LinkedIn",
    }, "Malaysia")
    assert posting["highlights"] == [{"title": "Qualifications", "items": ["Python"]}]
    assert (posting["schedule"], posting["posted"], posting["via"], posting["remote"]) == (
        "Full-time", "3 days ago", "LinkedIn", True)


def test_diverse_top_limits_chunks_per_document():
    ranked = [(Chunk(f"c{i}", doc, "GitHub", "", "t", "x"), 10 - i) for i, doc in enumerate([1, 1, 1, 1, 2, 3, 4])]
    assert [c.id for c in diverse_top(ranked, k=5)] == ["c0", "c1", "c4", "c5", "c6"]


def test_diverse_top_reserves_slots_for_proof():
    """README and resume chunks rank first on keyword density; the records that prove them still get in."""
    kinds = ["repo", "repo", "resume", "repo", "page", "repo-stats", "notebook", "answer", "stats"]
    ranked = [(Chunk(f"c{i}", i, "GitHub", "", "t", "x", kind), 10 - i) for i, kind in enumerate(kinds)]
    picked = diverse_top(ranked, k=6, code_slots=3)
    assert [c.id for c in picked] == ["c0", "c1", "c2", "c5", "c6", "c7"]  # 3 claims + 3 proof, in rank order
    only_claims = [(Chunk(f"p{i}", i, "GitHub", "", "t", "x", "repo"), 1) for i in range(8)]
    assert len(diverse_top(only_claims, k=6, code_slots=3)) == 6  # unused proof slots go to claims


def test_code_snippet_starts_at_the_best_line():
    text = "[GitHub code] r/s.py (lines 1-4):\nimport os\nimport chromadb\nclient = chromadb.Client()\nx = 1"
    assert code_snippet(text, set(tokenize("chromadb vector store"))).startswith("import chromadb\nclient")


def test_document_kinds_are_known():
    doc = Document(source="GitHub", kind="repo-stats", url="u", title="t", text="x")
    assert doc.kind not in CLAIM_KINDS

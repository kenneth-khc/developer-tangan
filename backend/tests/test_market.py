import time

import httpx
import pytest
from fastapi.testclient import TestClient

from app.jobs.market import classify_state, market_view, refresh_market
from app.jobs.niche import classify_niche
from app.jobs.serpapi import clean_description, normalize
from app.main import app


@pytest.mark.parametrize(
    ("location", "state"),
    [
        ("Kuala Lumpur, Federal Territory of Kuala Lumpur, Malaysia", "Kuala Lumpur"),
        ("Petaling Jaya, Selangor, Malaysia", "Selangor"),
        ("Cyberjaya, Malaysia", "Selangor"),
        ("George Town, Pulau Pinang, Malaysia", "Penang"),
        ("Johor Bahru, Johor, Malaysia", "Johor"),
        ("Kuala Terengganu, Terengganu, Malaysia", "Terengganu"),
        ("Kuching, Malaysia", "Sarawak"),
        ("Malaysia", None),
        ("Anywhere", None),
    ],
)
def test_classify_state(location, state):
    assert classify_state(location) == state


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
        "Key Responsibilities",
        "• Develop and maintain apps",
        "• Understand customer requirements",
        "• Design and test systems",
        "",
        "Python Developer",
        "Job Location: Puchong",
        "Employment Type: Full-time Preferred",
        "Job Description",
        "We hire.",
        "Education & Experience",
        "• Degree in computing or related field",
        "• 3+ years with Node.js and Python 3.10",
        "• Strong JavaScript",
    ]
    assert clean_description(cleaned) == cleaned  # idempotent, so cached postings can be re-cleaned


def test_clean_description_and_highlights():
    text = "About us\r\n\r\n\r\n  We build   apps.\n- Python\n* Docker\n1. Ship it\n\n\nApply now"
    assert clean_description(text) == "About us\n\nWe build apps.\n• Python\n• Docker\n• Ship it\n\nApply now"
    posting = normalize(
        {
            "title": "Dev",
            "company_name": "Co",
            "description": "x",
            "job_highlights": [{"title": "Qualifications", "items": ["Python"]}, {"title": "Empty", "items": []}],
            "detected_extensions": {"schedule_type": "Full-time", "posted_at": "3 days ago", "work_from_home": True},
            "via": "via LinkedIn",
        },
        "Malaysia",
    )
    assert posting["highlights"] == [{"title": "Qualifications", "items": ["Python"]}]
    assert (posting["schedule"], posting["posted"], posting["via"], posting["remote"]) == (
        "Full-time",
        "3 days ago",
        "LinkedIn",
        True,
    )


def serp_page(titles, location, next_token=None):
    body = {
        "jobs_results": [{"title": t, "company_name": "Co", "location": location, "description": t} for t in titles]
    }
    if next_token:
        body["serpapi_pagination"] = {"next_page_token": next_token}
    return body


async def test_refresh_pages_dedupes_and_tags(respx_mock, db, settings):
    settings.serpapi_key = "k"

    def respond(request):
        params = request.url.params
        if params.get("next_page_token"):
            return httpx.Response(
                200, json=serp_page([params["q"] + " II", params["q"]], "Shah Alam, Selangor, Malaysia")
            )
        return httpx.Response(200, json=serp_page([params["q"]], "Shah Alam, Selangor, Malaysia", "tok"))

    route = respx_mock.get("https://serpapi.com/search.json").mock(side_effect=respond)
    async with httpx.AsyncClient() as client:
        snapshot = await refresh_market(client, db, settings, ["Cybersecurity", "Game development"])
    assert route.call_count == 4  # 2 niches x 2 pages
    assert snapshot["searches_used"] == 4
    titles = sorted(p["title"] for p in snapshot["postings"])
    assert titles == ["cyber security", "cyber security II", "game developer", "game developer II"]
    first = next(p for p in snapshot["postings"] if p["title"] == "cyber security")
    assert (first["niche"], first["state"], first["source"]) == ("Cybersecurity", "Selangor", "map")
    assert db.get_market()["refreshed_at"] <= time.time()


async def test_market_view_merges_analysis_postings(db, settings):
    db.set_market({"refreshed_at": time.time(), "searches_used": 0, "warnings": [], "postings": []})
    db.set_job_cache(
        "q",
        [
            {"title": "Data Engineer", "company": "A", "location": "Ipoh, Perak", "description": ""},
            {"title": "Barista", "company": "B", "location": "KL", "description": ""},
        ],
    )
    view = market_view(db, settings)
    assert [(p["title"], p["niche"], p["state"], p["source"]) for p in view["postings"]] == [
        ("Data Engineer", "Data engineering", "Perak", "analysis")
    ]


def test_market_api_disabled_without_key(respx_mock):
    respx_mock.route(host="testserver").pass_through()
    with TestClient(app) as client:
        body = client.get("/api/market").json()
        assert body["status"] == "disabled" and body["postings"] == []
        assert client.post("/api/market/refresh").status_code == 400


def test_market_api_refreshes_when_stale(respx_mock):
    respx_mock.route(host="testserver").pass_through()
    respx_mock.get("https://serpapi.com/search.json").respond(json=serp_page(["Game Dev"], "Kuching, Sarawak"))
    with TestClient(app) as client:
        settings = client.app.state.settings  # shared by every test (get_settings is cached): restore it
        settings.serpapi_key = "k"
        try:
            first = client.get("/api/market").json()
            assert first["status"] == "refreshing"
            deadline = time.time() + 5
            while time.time() < deadline:
                body = client.get("/api/market").json()
                if body["status"] != "refreshing":
                    break
                time.sleep(0.05)
            assert body["status"] == "ready" and body["searches_used"] == 6  # 6 niches, no next page
            assert client.post("/api/market/refresh").status_code == 429  # refreshed < 1 hour ago
        finally:
            settings.serpapi_key = None


def test_market_api_disabled_in_demo_mode(respx_mock):
    """DATA_SOURCE=demo keeps the map off SerpAPI even with a key (the free deploy's database resets on restart)."""
    respx_mock.route(host="testserver").pass_through()
    serp = respx_mock.get("https://serpapi.com/search.json").respond(json=serp_page(["Game Dev"], "Kuching, Sarawak"))
    with TestClient(app) as client:
        settings = client.app.state.settings  # shared by every test (get_settings is cached): restore it
        settings.serpapi_key, settings.data_source = "k", "demo"
        try:
            body = client.get("/api/market").json()
            assert body["status"] == "disabled" and "DATA_SOURCE=demo" in body["message"]
            assert client.post("/api/market/refresh").status_code == 400
            assert serp.call_count == 0
        finally:
            settings.serpapi_key, settings.data_source = None, None

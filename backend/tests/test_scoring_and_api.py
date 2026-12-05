import base64
from datetime import date

import httpx
import pytest
from conftest import allow_all, router
from fastapi.testclient import TestClient

from app.job import parse_job
from app.main import Services, app, get_services
from app.parsers.github import GitHubParser
from app.parsers.resume import parse_resume_text
from app.scoring import merge_profiles, score_fit

TODAY = date(2026, 12, 5)


async def full_profile(mock_client, resume_text):
    from app.parsers.website import WebsiteParser
    gh = await GitHubParser(mock_client).parse("alexr")
    web = await WebsiteParser(mock_client, allow_all).parse("alexr.dev")
    return merge_profiles([gh, web, parse_resume_text(resume_text, today=TODAY)])


async def test_strong_fit(mock_client, resume_text, job_text):
    r = score_fit(await full_profile(mock_client, resume_text), parse_job(None, job_text))
    assert r.verdict == "strong fit" and r.overall_score >= 75
    assert set(r.components) == {"skills", "projects"}  # coding only: no years or degree
    assert abs(sum(c.weight for c in r.components.values()) - 1) < 0.01
    assert any(s.startswith("Go:") for s in r.strengths)
    # SQL is implied by PostgreSQL used at work, so it isn't flagged as "only listed"
    assert not any(g.startswith("SQL ") for g in r.gaps)
    # Kafka is only in the skills list + blog → flagged, and not called a strength
    assert any(g.startswith("Kafka is only listed") for g in r.gaps)
    assert not any(s.startswith("Kafka") for s in r.strengths)


async def test_weak_fit_and_cap(mock_client, resume_text):
    profile = await full_profile(mock_client, resume_text)
    r = score_fit(profile, parse_job("Robotics Engineer", None))
    # 2 of 4 required skills; the 4 missing nice-to-haves don't lower the score, Linux adds a little
    assert r.verdict == "partial fit" and 50 <= r.overall_score < 60
    assert r.bonus.earned == ["Linux"] and 0 < r.bonus.points < 3
    assert any("ROS" in g for g in r.gaps)
    ros = next(st for st in r.narrative.next_steps if st.skill == "ROS")
    assert ros.priority == "high" and ros.title == "Simulate a robot" and "ROS" in ros.how
    assert r.recommendations[0] == f"{r.narrative.next_steps[0].title}: {r.narrative.next_steps[0].how}"
    assert r.narrative.headline.startswith("Partial fit for Robotics Engineer")
    assert "nothing yet for" in r.narrative.summary and "The biggest gap" in r.narrative.gaps


async def test_alternatives_group_best_member(mock_client, resume_text):
    profile = await full_profile(mock_client, resume_text)
    r = score_fit(profile, parse_job(None, "Requirements\n- Java or Rust\n- Haskell"))
    group = next(m for m in r.skill_matches if m.skill == "Java or Rust")
    assert group.status == "strong"  # satisfied by Rust
    assert next(m for m in r.skill_matches if m.skill == "Haskell").status == "missing"


def test_inference_does_not_stack():
    from app.models import SourceProfile
    from app.parsers import add_evidence
    p = SourceProfile(source="resume", identifier="x")
    for lib in ["Django", "Flask", "Pandas", "NumPy", "SciPy", "PyTorch"]:
        add_evidence(p.skills, lib, "resume", "listed", "skills section", 0.5)
    py = next(s for s in merge_profiles([p]).skills if s.skill == "Python")
    assert len(py.evidence) == 1 and py.level != "strong"


# ---------- API ----------

JOB = {"job_title": "Senior Backend Engineer"}


@pytest.fixture
def client(job_text, monkeypatch):
    monkeypatch.delenv("API_KEYS", raising=False)
    JOB["job_description"] = job_text
    mock = httpx.AsyncClient(transport=httpx.MockTransport(router()))
    services = Services(mock)
    services.website.check_url = allow_all
    app.dependency_overrides[get_services] = lambda: services
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


def resume_file(text):
    return {"resume": ("resume.txt", text.encode(), "text/plain")}


def test_health(client):
    body = client.get("/health").json()
    assert body["status"] == "ok" and body["api_version"] == "1"


def test_job_parse_endpoint(client, job_text):
    r = client.post("/v1/job/parse", json={"title": "Senior Backend Engineer", "description": job_text})
    assert r.status_code == 200 and "Go" in r.json()["required_skills"]


def test_analyze_form(client, resume_text):
    r = client.post("/v1/analyze", data={**JOB, "github_username": "alexr", "website_urls": "alexr.dev"},
                    files=resume_file(resume_text))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["verdict"] == "strong fit" and len(body["profile"]["sources"]) == 3


def test_analyze_json_matches_form(client, resume_text, job_text):
    form = client.post("/v1/analyze", data={**JOB, "github_username": "alexr"}, files=resume_file(resume_text)).json()
    payload = {
        "job": {"title": JOB["job_title"], "description": job_text},
        "github_username": "alexr",
        "resume": {"filename": "resume.txt", "content_base64": base64.b64encode(resume_text.encode()).decode()},
    }
    js = client.post("/v1/analyze/json", json=payload)
    assert js.status_code == 200, js.text
    assert js.json()["overall_score"] == form["overall_score"]
    # resume as plain text works too
    payload["resume"] = {"text": resume_text}
    assert client.post("/v1/analyze/json", json=payload).json()["overall_score"] == form["overall_score"]


def test_profile_discovers_github_from_website(client):
    r = client.post("/v1/profile/json", json={"website_urls": ["https://alexr.dev"]})
    assert r.status_code == 200
    body = r.json()
    assert any(s.startswith("github:alexr") for s in body["sources"])
    assert any("discovered" in w for w in body["warnings"])


def test_partial_failure_is_a_warning(client, resume_text):
    r = client.post("/v1/analyze", data={**JOB, "github_username": "nobody-here"}, files=resume_file(resume_text))
    assert r.status_code == 200
    assert any("github:nobody-here failed" in w for w in r.json()["profile"]["warnings"])


def test_job_title_and_description_required(client, resume_text):
    for data in ({"job_title": "SWE"}, {"job_description": JOB["job_description"]},
                 {"job_title": "string", "job_description": "string"},  # Swagger placeholders
                 {"job_title": "SWE", "job_description": "Python"}):  # too short to be a posting
        r = client.post("/v1/analyze", data=data, files=resume_file(resume_text))
        assert r.status_code == 422, data
        err = r.json()["error"]
        assert err["code"] == "invalid_request" and err["details"]
    r = client.post("/v1/analyze/json", json={"job": {"title": "SWE"}, "resume": {"text": resume_text}})
    assert r.status_code == 422 and r.json()["error"]["details"][0]["field"] == "job.description"


def test_error_shape(client, resume_text):
    r = client.post("/v1/analyze", data=JOB)
    assert r.status_code == 400 and r.json()["error"]["code"] == "no_sources"
    r = client.post("/v1/analyze", data={**JOB, "github_username": "nobody-here"})
    assert r.status_code == 404
    assert r.json()["error"] == {"code": "all_sources_failed", "message": "None of the sources could be parsed",
                                 "details": {"github:nobody-here": "GitHub user not found"}}
    r = client.post("/v1/analyze/json", json={"job": {"title": "SWE", "description": JOB["job_description"]},
                                              "resume": {"text": "x", "content_base64": "eA=="}})
    assert r.status_code == 422  # exactly one of text / content_base64
    r = client.post("/v1/analyze/json", json={"job": {"title": "SWE", "description": JOB["job_description"]},
                                              "resume": {"filename": "a.pdf", "content_base64": "not base64!"}})
    assert r.status_code == 422 and "base64" in r.json()["error"]["message"]
    assert client.get("/v1/nope").json()["error"]["code"] == "not_found"


def test_api_key(client, monkeypatch, job_text):
    monkeypatch.setenv("API_KEYS", "k1, k2")
    body = {"title": "Backend Engineer", "description": job_text}
    assert client.post("/v1/job/parse", json=body).status_code == 401
    assert client.post("/v1/job/parse", json=body, headers={"X-API-Key": "wrong"}).json()["error"]["code"] == "unauthorized"
    assert client.post("/v1/job/parse", json=body, headers={"X-API-Key": "k2"}).status_code == 200
    assert client.get("/health").json()["auth_required"] is True  # health stays open


def test_inferred_evidence_says_what_it_came_from(resume_text):
    from app.parsers.resume import parse_resume_text
    from app.scoring import merge_profiles
    p = merge_profiles([parse_resume_text(resume_text)])
    inferred = [e for s in p.skills for e in s.evidence if e.kind == "inferred"]
    assert inferred and all(e.url is None and e.location.startswith("implied by your ") for e in inferred)



async def test_years_and_degree_dont_change_the_score(mock_client, resume_text, job_text):
    from app.parsers.resume import parse_resume_text
    from app.scoring import merge_profiles
    job = parse_job(None, job_text + "\nRequirements\n- 10+ years of professional experience\n- PhD in Computer Science")
    base = merge_profiles([parse_resume_text(resume_text)])
    novice = base.model_copy(update={"total_years_experience": 0.0, "education_level": None})
    veteran = base.model_copy(update={"total_years_experience": 15.0, "education_level": 4})
    a, b = score_fit(novice, job), score_fit(veteran, job)
    assert a.overall_score == b.overall_score and a.narrative == b.narrative
    text = " ".join([a.narrative.summary, a.narrative.strengths, a.narrative.gaps])
    assert "years of experience" not in text and "degree" not in text



def _bonus_case(resume_text, nice_to_have: str):
    from app.parsers.resume import parse_resume_text
    from app.scoring import merge_profiles
    profile = merge_profiles([parse_resume_text(resume_text)])
    job = parse_job("Backend Engineer", "Requirements\n- Go and Python\n- PostgreSQL\n- Haskell and Elixir\n"
                                        + (f"Nice to have\n- {nice_to_have}\n" if nice_to_have else ""))
    return score_fit(profile, job)


def test_nice_to_haves_only_add_points(resume_text):
    none = _bonus_case(resume_text, "")
    have = _bonus_case(resume_text, "Docker, Terraform and Git")
    lack = _bonus_case(resume_text, "Haskell, OCaml and Scala")
    assert none.bonus is None
    assert lack.overall_score == none.overall_score and lack.bonus.points == 0  # missing ones cost nothing
    assert have.overall_score > none.overall_score
    assert abs(have.overall_score - (none.overall_score + have.bonus.points)) <= 1  # rounding
    assert 0 < have.bonus.points <= 10 and "Docker" in have.bonus.earned
    assert "bonus points" in have.narrative.summary and "bonus points" in have.narrative.how_scored
    assert "don't lower your score" in lack.narrative.gaps


def test_bonus_cannot_hide_missing_required_skills(resume_text):
    from app.parsers.resume import parse_resume_text
    from app.scoring import merge_profiles
    profile = merge_profiles([parse_resume_text(resume_text)])
    job = parse_job("Engineer", "Requirements\n- Haskell\n- Elixir\n- OCaml\n- Go\n"
                                "Nice to have\n- Docker, Kubernetes, Terraform, Python, PostgreSQL")
    r = score_fit(profile, job)
    assert r.bonus.points > 5 and r.overall_score < 50  # most required skills missing: still capped


def test_only_nice_to_haves_are_the_base(resume_text):
    from app.parsers.resume import parse_resume_text
    from app.scoring import merge_profiles
    r = score_fit(merge_profiles([parse_resume_text(resume_text)]),
                  parse_job("Engineer", "Nice to have\n- Go\n- Python\n- Haskell"))
    assert r.bonus is None and r.overall_score > 0 and "nice-to-have" in r.components["skills"].explanation

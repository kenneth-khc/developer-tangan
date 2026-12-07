import io
from datetime import date

import pytest
from conftest import allow_all

from app.parsers import ParserError
from app.parsers.github import GitHubParser
from app.parsers.resume import extract_text, merge_years, parse_resume, parse_resume_text
from app.parsers.website import WebsiteParser, assert_public_url

TODAY = date(2026, 12, 5)


# ---------- GitHub ----------

async def test_github_profile(mock_client):
    p = await GitHubParser(mock_client).parse("alexr")
    assert p.source == "github"
    assert {"Rust", "Go", "Distributed Systems", "gRPC", "Docker", "Kubernetes"} <= set(p.skills)
    assert "JavaScript" not in p.skills  # forked repo skipped
    assert p.stats["forks_skipped"] == 1 and p.stats["total_stars"] == 123
    rust = max(p.skills["Rust"], key=lambda e: e.weight)
    assert rust.kind == "code" and "kvstore" in rust.detail
    # A popular, recent repo counts more than a tiny stale one
    assert rust.weight > p.skills["Bash"][0].weight
    assert p.links["website"] == "https://alexr.dev"
    assert [pr.name for pr in p.projects][0] == "kvstore"


async def test_github_cache(mock_client):
    gh = GitHubParser(mock_client)
    await gh.parse("alexr")
    n = len(mock_client.calls)
    await gh.parse("AlexR")
    assert len(mock_client.calls) == n


async def test_github_errors(mock_client):
    gh = GitHubParser(mock_client)
    with pytest.raises(ParserError) as e:
        await gh.parse("nobody-here")
    assert e.value.status == 404
    with pytest.raises(ParserError) as e:
        await gh.parse("ratelimited")
    assert e.value.status == 429 and "GITHUB_TOKEN" in str(e.value)
    with pytest.raises(ParserError) as e:
        await gh.parse("../etc/passwd")
    assert e.value.status == 400


# ---------- website ----------

async def test_website_parse(mock_client):
    p = await WebsiteParser(mock_client, allow_all).parse("alexr.dev")
    assert p.links == {"github": "https://github.com/alexr", "linkedin": "https://www.linkedin.com/in/alexr"}
    assert {"Go", "Kafka", "gRPC", "Distributed Systems"} <= set(p.skills)
    assert "React" not in p.skills  # inside <script>
    assert p.skills["Kafka"][0].weight > p.skills["gRPC"][0].weight  # repeated mentions


async def test_website_redirects(mock_client):
    p = await WebsiteParser(mock_client, allow_all).parse("https://old.alexr.dev/")
    assert p.identifier == "https://alexr.dev/"
    with pytest.raises(ParserError, match="non-public"):
        await WebsiteParser(mock_client, allow_all).parse("https://evil.example/")  # redirects to metadata IP
    with pytest.raises(ParserError, match="not a web page"):
        await WebsiteParser(mock_client, allow_all).parse("https://files.example/")


@pytest.mark.parametrize("url", ["http://127.0.0.1/", "http://localhost:8000/", "http://10.0.0.5/", "file:///etc/passwd"])
async def test_ssrf_guard(url):
    with pytest.raises(ParserError):
        await assert_public_url(url)


# ---------- resume ----------

def test_resume_sections_and_experience(resume_text):
    p = parse_resume_text(resume_text, today=TODAY)
    assert [e.start for e in p.experience] == ["2021-03", "2020-06"]
    assert p.experience[0].end == "present" and "Acme Cloud" in p.experience[0].header
    assert "Go" in p.experience[0].skills
    assert p.total_years_experience == 6.0
    assert p.education_level == 2
    assert [pr.name for pr in p.projects] == ["kvstore", "Toy Compiler"]
    # Used at work beats merely listed
    go = {e.kind: e.weight for e in p.skills["Go"]}
    assert go["work"] > go["listed"]
    assert {e.kind for e in p.skills["Kafka"]} == {"listed"}


def test_overlapping_jobs_counted_once():
    assert merge_years([(2020.0, 2022.0), (2021.0, 2023.0), (2025.0, 2026.0)]) == 4.0


def test_degree_abbreviations_need_education_section():
    text = "Jane\nWorked on MS Office plugins with 200 ms latency, Python and Go for years.\n" * 2
    assert parse_resume_text(text, today=TODAY).education_level is None
    text2 = text + "\nEducation\nMS Computer Science, MIT\n"
    assert parse_resume_text(text2, today=TODAY).education_level == 3


def test_resume_pdf_and_docx(resume_text):
    from docx import Document

    buf = io.BytesIO()
    doc = Document()
    for line in resume_text.splitlines():
        doc.add_paragraph(line)
    doc.save(buf)
    p = parse_resume(buf.getvalue(), "cv.docx")
    assert p.total_years_experience and "Go" in p.skills

    with pytest.raises(ParserError) as e:
        extract_text(b"%PDF-1.4 garbage", "cv.pdf")
    assert e.value.status == 422
    with pytest.raises(ParserError) as e:
        parse_resume(b"hello", "cv.pages")
    assert e.value.status == 415
    with pytest.raises(ParserError, match="almost no"):
        parse_resume(b"   ", "cv.txt")


def test_resume_ordinal_dates_lowercase_degree_and_extra_headings():
    text = """Jane Doe
Work Experience
Production Coordinator
Acme Sdn Bhd | 1st April 2025 – 30th Apr 2026
• Coordinated orders and data entry in Excel
Data Entry
Beta Services| 1st Oct 2021 – 31th Mar 2025
• Updated records
Education
Bsc in Psychology
Some University | Sept 2015 – Jul 2018
Languages
• English
"""
    p = parse_resume_text(text, today=TODAY)
    assert [(e.start, e.end) for e in p.experience] == [("2025-04", "2026-04"), ("2021-10", "2025-03")]
    assert p.total_years_experience == 4.6
    assert p.education_level == 2
    assert "Excel" in p.skills


def test_swagger_placeholders_ignored():
    from app.main import clean
    assert clean("string") is None and clean("  ") is None and clean(" alexr ") == "alexr"


def test_resume_evidence_says_where_the_skill_shows(resume_text):
    p = parse_resume_text(resume_text, today=TODAY)
    work = next(e for e in p.skills["Go"] if e.kind == "work")
    assert work.location == "Resume › Experience › Software Engineer, Acme Cloud | Mar 2021 – Present"
    assert work.quote == "Built Go microservices handling 20k requests/sec on Kubernetes (AWS EKS)"
    airflow = p.skills["Airflow"][0]  # under the second job
    assert "Software Engineering Intern, DataCo" in airflow.location and "Airflow" in airflow.quote
    rust = next(e for e in p.skills["Rust"] if e.kind == "project")
    assert rust.location == "Resume › Projects › kvstore" and "Raft" in rust.quote
    kafka = p.skills["Kafka"][0]
    assert kafka.location == "Resume › Skills" and kafka.quote.startswith("Tools:")
    assert all(e.url is None for evs in p.skills.values() for e in evs)


async def test_github_evidence_links_to_the_repo(mock_client):
    p = await GitHubParser(mock_client).parse("alexr")
    rust = max(p.skills["Rust"], key=lambda e: e.weight)
    assert rust.url == "https://github.com/alexr/kvstore" and rust.location == "GitHub repo kvstore"
    docker = p.skills["Docker"][0]
    assert docker.quote == "Deployed with Docker and Kubernetes."  # the README sentence that mentions it
    bio = next(e for e in p.skills["Go"] if e.location == "GitHub bio")
    assert bio.url.startswith("https://github.com/") and bio.quote == "Go & Rust."


# ---------- GitHub deep scan ----------

def test_deep_scan_picks_config_then_key_source_files():
    from app.parsers.github import pick_files
    tree = [
        {"type": "blob", "path": "src/utils/strings.py", "size": 900},
        {"type": "blob", "path": "src/main.py", "size": 700},
        {"type": "blob", "path": "tests/test_main.py", "size": 2000},
        {"type": "blob", "path": "node_modules/react/index.js", "size": 900},
        {"type": "blob", "path": "dist/app.min.js", "size": 900},
        {"type": "blob", "path": "src/__init__.py", "size": 10},
        {"type": "blob", "path": "logo.png", "size": 9000},
        {"type": "blob", "path": "package.json", "size": 400},
        {"type": "blob", "path": ".github/workflows/ci.yml", "size": 300},
        {"type": "blob", "path": ".vscode/settings.json", "size": 300},
        {"type": "tree", "path": "src"},
    ]
    assert pick_files(tree) == [
        ("package.json", "config"), (".github/workflows/ci.yml", "config"),
        ("src/main.py", "code"), ("src/utils/strings.py", "code"), ("tests/test_main.py", "code"),
    ]


async def test_deep_scan_reads_picked_repos_code(respx_mock):
    import httpx
    from conftest import mock_github, mock_github_code
    mock_github(respx_mock)
    mock_github_code(respx_mock)
    async with httpx.AsyncClient() as client:
        gh = GitHubParser(client)
        docs, warnings = await gh.read_code("https://github.com/aisyah-dev", ["ML-Starter", "forked", "ghost"])
        listed = await gh.list_repos("aisyah-dev")
    assert [(d["kind"], d["title"]) for d in docs] == [("config", "ml-starter/Dockerfile"),
                                                        ("code", "ml-starter/app/serve.py")]
    assert docs[1]["url"] == "https://github.com/aisyah-dev/ml-starter/blob/main/app/serve.py"
    assert "def predict" in docs[1]["text"]
    assert any("forked" in w and "forks" in w for w in warnings)
    assert any("ghost" in w for w in warnings)
    assert [(r["name"], r["fork"]) for r in listed] == [("ml-starter", False), ("forked", True)]


async def test_deep_scan_limits_the_profile_to_picked_repos(respx_mock):
    import httpx
    from conftest import mock_github, iso
    mock_github(respx_mock)
    api = "https://api.github.com"
    respx_mock.get(f"{api}/users/aisyah-dev/repos").respond(json=[
        {"name": "ml-starter", "full_name": "aisyah-dev/ml-starter", "html_url": "https://github.com/aisyah-dev/ml-starter",
         "description": "pandas", "language": "Python", "stargazers_count": 5, "pushed_at": iso(30), "size": 400},
        {"name": "web-app", "full_name": "aisyah-dev/web-app", "html_url": "https://github.com/aisyah-dev/web-app",
         "description": "React", "language": "TypeScript", "stargazers_count": 1, "pushed_at": iso(10), "size": 400},
    ])
    respx_mock.get(f"{api}/repos/aisyah-dev/web-app/languages").respond(json={"TypeScript": 100})
    respx_mock.get(f"{api}/repos/aisyah-dev/web-app/readme").respond(text="# web-app")
    async with httpx.AsyncClient() as client:
        part = await GitHubParser(client).parse("aisyah-dev", only=frozenset({"web-app"}))
    assert [p.name for p in part.projects] == ["web-app"]

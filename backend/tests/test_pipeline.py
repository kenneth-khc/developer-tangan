"""The /api pipeline (ported from the old Ollama backend with its tests): profiles are read by the /v1 parsers,
the model is a FakeLLM, and the network is respx."""

import httpx

from app.main import Services
from app.pipeline.pipeline import AnalysisInput, Pipeline
from conftest import allow_all, mock_github

SERP = {
    "jobs_results": [
        {
            "title": "Frontend Developer",
            "company_name": "Web Co",
            "location": "Penang",
            "description": "React, CSS and accessibility.",
            "share_link": "https://g.co/1",
        },
        {
            "title": "Junior ML Engineer",
            "company_name": "Data Sdn Bhd",
            "location": "Kuala Lumpur",
            "description": "Python, pandas, FastAPI model serving with Docker.",
            "detected_extensions": {"salary": "RM 4K–6K a month"},
            "apply_options": [{"link": "https://apply/2"}],
        },
    ]
}


def make_pipeline(db, settings, llm, client) -> Pipeline:
    return Pipeline(db, settings, llm, client, Services(client), check_url=allow_all)


async def run(db, settings, llm, inp) -> dict:
    async with httpx.AsyncClient() as client:
        db.create_analysis("a1")
        await make_pipeline(db, settings, llm, client).run("a1", inp)
    return db.get_analysis("a1")


async def test_pipeline_grounds_citations_and_builds_contract(respx_mock, db, settings, fake_llm):
    mock_github(respx_mock)
    settings.serpapi_key = "test-key"
    serp_route = respx_mock.get("https://serpapi.com/search.json").respond(json=SERP)

    row = await run(
        db,
        settings,
        fake_llm,
        AnalysisInput(
            profiles=["https://github.com/aisyah-dev", "https://www.linkedin.com/in/aisyah"],
            job="Junior ML Engineer. Python, FastAPI, Docker, Rust firmware.",
            location="Selangor",
            resume=("cv.txt", b"Built a pandas data pipeline and a FastAPI prediction service for a retail client."),
        ),
    )
    assert row["status"] == "done", row["error"]
    result = row["result"]

    assert result["niche"] == "AI / Machine learning"  # snapped to a seeded niche
    assert result["seniority"] == "entry"
    names = [s["name"] for s in result["skills"]]
    assert names == ["Python", "Model deployment", "Embedded Rust"]  # duplicate requirement removed

    by_name = {s["name"]: s for s in result["skills"]}
    python = by_name["Python"]
    assert len(python["evidence"]) == 1  # bogus c999 and duplicate cite dropped
    # FakeLLM says tier 3: README/resume text is a claim, so capped at Partial; measured repo facts are proof
    cited = python["evidence"][0]["kind"]
    assert python["tier"] == (2 if cited in ("repo", "resume") else 3)
    assert (
        python["evidence"][0]["url"].startswith("https://github.com/aisyah-dev")
        or python["evidence"][0]["source"] == "Resume"
    )
    rust = by_name["Embedded Rust"]
    assert rust["tier"] == 1 and rust["evidence"] == [] and rust["coverage"] == "No matching evidence"
    # next steps come through (blank ones dropped), even for a gap with no evidence: they say what to build
    steps = python["next_steps"][1:] if python["tier"] == 2 else python["next_steps"]
    assert python["tier"] == 3 or python["next_steps"][0].startswith("Show the code:")
    assert steps == ["Evaluation with numbers: add a metrics table to your README"]
    assert rust["next_steps"] == ["Evaluation with numbers: add a metrics table to your README"]
    assert fake_llm.temperatures["ProjectIdeas"] == settings.projects_temperature == 0.8
    assert fake_llm.temperatures["SkillJudgements"] == 0

    titles = [p["title"] for p in result["projects"]]
    assert "ml-starter" not in titles and len(titles) == 2  # duplicate of an existing repo dropped
    rust_project = next(p for p in result["projects"] if "Rust" in p["title"])
    assert rust_project["tags"] == ["Embedded Rust"]  # tags normalised to real skill names
    assert next(p for p in result["projects"] if "Malay" in p["title"])["tags"]  # fallback to gap skills

    assert result["resources"] and all(
        set(r) == {"title", "type", "description", "duration"} for r in result["resources"]
    )

    jobs = result["jobs"]
    assert jobs[0]["company"] == "Data Sdn Bhd" and jobs[0]["tier"] == 3 and jobs[0]["url"] == "https://apply/2"
    assert jobs[0]["salary"] == "RM 4K–6K a month" and jobs[1]["salary"] == "Salary not listed"
    assert serp_route.calls.last.request.url.params["q"] == "Machine Learning Engineer Selangor"

    assert any("linkedin.com" in w for w in row["warnings"])
    # one judgement call per requirement (3 after the duplicate is removed)
    assert fake_llm.calls == ["JobUnderstanding", *["SkillJudgements"] * 3, "ProjectIdeas", "JobJudgements"]
    assert db.get_chunks("a1")  # evidence persisted in the temporary store


async def test_job_cache_avoids_second_serpapi_call(respx_mock, db, settings, fake_llm):
    mock_github(respx_mock)
    settings.serpapi_key = "test-key"
    serp_route = respx_mock.get("https://serpapi.com/search.json").respond(json=SERP)
    inp = AnalysisInput(profiles=["https://github.com/aisyah-dev"], job="ML engineer")
    async with httpx.AsyncClient() as client:
        pipeline = make_pipeline(db, settings, fake_llm, client)
        for analysis_id in ("x1", "x2"):
            db.create_analysis(analysis_id)
            await pipeline.run(analysis_id, inp)
    assert serp_route.call_count == 1
    assert db.get_analysis("x2")["result"]["jobs"]


async def test_no_serpapi_key_means_no_jobs_and_a_warning(respx_mock, db, settings, fake_llm):
    mock_github(respx_mock)
    row = await run(db, settings, fake_llm, AnalysisInput(profiles=["https://github.com/aisyah-dev"], job="ML"))
    assert row["status"] == "done"
    assert row["result"]["jobs"] == []
    assert any("SERPAPI_KEY" in w for w in row["warnings"])


async def test_failed_scrape_is_a_warning_not_a_failure(respx_mock, db, settings, fake_llm):
    respx_mock.get("https://api.github.com/users/ghost").respond(404)
    respx_mock.get("https://api.github.com/users/ghost/repos").respond(404)
    row = await run(db, settings, fake_llm, AnalysisInput(profiles=["https://github.com/ghost"], job="ML"))
    assert row["status"] == "done"
    assert all(s["tier"] == 1 for s in row["result"]["skills"])
    assert any("github.com/ghost" in w for w in row["warnings"])


async def test_blocked_job_url_is_a_user_facing_error(db, settings, fake_llm):
    row = await run(
        db,
        settings,
        fake_llm,
        AnalysisInput(profiles=["https://example.com/me"], job="https://www.linkedin.com/jobs/view/123"),
    )
    assert row["status"] == "error" and "Paste the job" in row["error"]


def test_cap_job_tier():
    from app.pipeline.pipeline import cap_job_tier
    from app.pipeline.result import Skill

    def skills(*tiers):
        return [Skill(name=f"s{i}", tier=t, requirement="r", coverage="c") for i, t in enumerate(tiers)]

    assert cap_job_tier(3, {"title": "ML Engineer"}, skills(1, 1, 1)) == 1  # no evidence at all
    assert cap_job_tier(2, {"title": "Head of Machine Learning"}, skills(3, 2, 1, 1)) == 1
    assert cap_job_tier(3, {"title": "Senior Data Engineer"}, skills(3, 3, 3, 1)) == 3
    assert cap_job_tier(3, {"title": "Junior ML Engineer"}, skills(2, 1, 1)) == 3


def test_linked_github_repos():
    from app.pipeline.pipeline import linked_github_repos

    resume = (
        "RAG Pipeline | https://github.com/example-dev/42_RAG_against_the_machine ▪ Built...\n"
        "Engine | github.com/example-dev/42_call-me-maybe. Profile https://github.com/example-dev\n"
        "Again: https://github.com/Example-Dev/42_RAG_against_the_machine.git"
    )
    assert linked_github_repos(resume, exclude=["https://github.com/example-dev/42_call-me-maybe/"]) == [
        "https://github.com/example-dev/42_RAG_against_the_machine"
    ]


async def test_skipped_requirement_is_reassessed_alone(db, settings, fake_llm, monkeypatch):
    """A batch answer that leaves a requirement out must not turn it into a silent 'No matching evidence'.
    Assessment runs one requirement per call today; this keeps the safety net working if batching returns."""
    import app.pipeline.pipeline

    monkeypatch.setattr(app.pipeline.pipeline, "ASSESS_BATCH", 2)
    from app.pipeline.llm_schemas import JobUnderstanding, SkillJudgements
    from app.rag.bm25 import BM25Index
    from app.rag.chunker import Chunk

    calls = []
    real = fake_llm.structured

    async def skipping(schema, system, user, temperature=0.0, *, task=None):
        result = await real(schema, system, user, temperature, task=task)
        if schema is SkillJudgements:
            calls.append(user.count("## Requirement"))
            if len(calls) == 1:  # first (batched) answer drops requirement 2
                result.skills = [s for s in result.skills if s.number != 2]
        return result

    fake_llm.structured = skipping
    chunks = [
        Chunk("c1", 1, "GitHub", "https://github.com/u/rag", "rag", "hybrid rag pipeline with chromadb and bm25",
              "repo-stats"),
        Chunk("c2", 2, "GitHub", "https://github.com/u/api", "api", "fastapi docker endpoint uvicorn service",
              "repo-stats"),
    ]
    job = JobUnderstanding.model_validate(
        {
            "title": "AI Engineer",
            "niche": "AI / Machine learning",
            "seniority": "entry",
            "requirements": [
                {
                    "name": "API Development",
                    "requirement": "Build APIs",
                    "level": "core",
                    "keywords": ["fastapi", "docker", "api", "endpoint"],
                },
                {
                    "name": "RAG",
                    "requirement": "Build RAG systems",
                    "level": "core",
                    "keywords": ["rag", "chromadb", "retrieval", "bm25"],
                },
            ],
        }
    )
    pipeline = Pipeline(db, settings, fake_llm, None, None)
    skills = await pipeline.assess(job, BM25Index(chunks, [c.text for c in chunks]))
    assert calls == [2, 1]  # one batch, then the skipped requirement on its own
    rag = next(s for s in skills if s.name == "RAG")
    assert rag.tier == 3 and rag.evidence and rag.evidence[0].label == "rag"


def test_required_years_caps_readiness():
    from app.pipeline.pipeline import cap_job_tier, required_years
    from app.pipeline.result import Skill

    posting = (
        "Core Responsibilities\n• Build RAG pipelines\nKey Requirements\n• Bachelor's degree\n"
        "• Minimum 8 years of professional experience in software engineering, AI, or ML."
    )
    assert required_years(posting) == 8
    assert required_years("3-5 years of experience with Python") == 3
    assert required_years("At least 2 yrs working with Django; 4+ years experience preferred") == 4
    assert required_years("We have served clients for 20 years. Fresh graduates welcome.") is None
    assert required_years("A 12-month contract.") is None

    strong = [Skill(name=f"s{i}", tier=3, requirement="r", coverage="c") for i in range(4)]
    assert cap_job_tier(3, {"title": "AI/Machine Learning Engineer", "description": posting}, strong) == 1
    assert cap_job_tier(3, {"title": "Data Engineer", "description": "3+ years experience"}, strong) == 2
    assert cap_job_tier(3, {"title": "Graduate Engineer", "description": "0-1 years experience"}, strong) == 3


async def test_retired_platform_link_is_skipped_with_explanation(db, settings, fake_llm, respx_mock):
    from app.pipeline.pipeline import RunState

    async with httpx.AsyncClient() as client:
        pipeline = make_pipeline(db, settings, fake_llm, client)
        state = RunState("r1")
        docs = await pipeline.scrape(
            state, AnalysisInput(profiles=["https://play.picoctf.org/users/aisyah"], job="Security analyst")
        )
    assert docs == []
    assert any(w.startswith("picoCTF moved to CyLab Security Academy") for w in state.warnings)
    assert not respx_mock.calls  # never fetched


def test_short_role_input_keeps_its_own_title():
    from app.pipeline.pipeline import grounded_title

    assert grounded_title("Machine Learning Engineer", "Applied AI Intern") == "Applied AI Intern"
    assert grounded_title("Machine Learning Engineer", "applied ai intern") == "Applied AI Intern"
    assert grounded_title("Data Engineer", "senior devops engineer") == "DevOps Engineer"
    assert (
        grounded_title("ML Engineer", "Junior ML Engineer. Python, FastAPI, Docker") == "ML Engineer"
    )  # a description
    posting = "Applied AI Intern\nWe are hiring an intern to build LLM features with Python and LangChain."
    assert grounded_title("Applied AI Intern", posting) == "Applied AI Intern"  # full posting: the model decides
    assert grounded_title("ML Engineer", "https://example.com/jobs/123") == "ML Engineer"


def test_snap_niche_never_guesses_blindly():
    from app.pipeline.pipeline import snap_niche

    niches = ["AI / Machine learning", "Web development", "Cybersecurity", "Cloud / DevOps", "Data engineering"]
    assert snap_niche("AI", "Applied AI Intern", "", niches) == "AI / Machine learning"  # was "Data engineering"
    assert snap_niche("ai / machine learning", "x", "", niches) == "AI / Machine learning"
    assert snap_niche("Security", "SOC Analyst", "", niches) == "Cybersecurity"
    assert snap_niche("Software", "Frontend Developer", "React and TypeScript", niches) == "Web development"


async def test_understand_grounds_a_role_only_input(db, settings, fake_llm):
    job = await Pipeline(db, settings, fake_llm, None, None).understand("Applied AI Intern")
    assert job.title == "Applied AI Intern"  # FakeLLM says "Machine Learning Engineer"
    assert job.niche == "AI / Machine learning"


def test_tidy_feedback_enforces_specific_feedback():
    from app.pipeline.pipeline import tidy_feedback

    # strong skill: no invented gap, one step at most
    coverage, steps = tidy_feedback(
        3, "Your semantic.py shows ChromaDB retrieval, but lacks explicit ChromaDB usage.", ["a: x", "b: y"]
    )
    assert coverage == "Your semantic.py shows ChromaDB retrieval." and steps == ["a: x"]
    # partial skill: a specific gap stays, a vague one goes; vague steps are dropped
    assert tidy_feedback(2, "Your API shows FastAPI, but no tests for its endpoints.", [])[0] == (
        "Your API shows FastAPI, but no tests for its endpoints."
    )
    coverage, steps = tidy_feedback(
        2,
        "Your API shows FastAPI, but lacks detailed implementation of endpoints.",
        ["Add detailed implementation of REST routes", "Tests: add pytest tests for /search in api.py", " "],
    )
    assert coverage == "Your API shows FastAPI." and steps == ["Tests: add pytest tests for /search in api.py"]


def test_cap_claims_needs_proof_for_strong():
    from app.pipeline.pipeline import cap_claims
    from app.pipeline.result import Evidence

    def ev(kind):
        return Evidence(source="GitHub", label="x", url="", snippet="", note="", kind=kind)

    tier, coverage, steps = cap_claims(3, "Your RAG repo shows retrieval.", ["a: b"], [ev("repo"), ev("resume")])
    assert tier == 2 and coverage == (
        "Your RAG repo shows retrieval, but only described in your README and resume, not shown in your work."
    )
    assert steps[0].startswith("Show the code:") and steps[1] == "a: b"
    assert cap_claims(3, "c", [], [ev("repo"), ev("code")])[0] == 3  # code backs the claim
    assert cap_claims(3, "c", [], [ev("repo"), ev("repo-stats")])[0] == 3  # measured repo facts back the claim
    assert cap_claims(3, "c", [], [ev("credential")])[0] == 3  # third-party records (Credly, CTFtime) are not claims
    assert cap_claims(3, "c", [], [ev("page")])[0] == 2  # your own website is your own description
    assert cap_claims(3, "c", [], [ev("answer")])[0] == 3  # Stack Overflow answers are public work
    assert cap_claims(2, "c", ["s"], [ev("resume")]) == (2, "c", ["s"])  # partial stays as it was


def test_steps_never_ask_for_what_the_repo_shows():
    from app.pipeline.pipeline import RepoTokens, drop_shown_steps
    from app.rag.chunker import Chunk

    def chunk(title, text, kind="code"):
        return Chunk(id="c", doc_id=1, source="GitHub", url="u", title=title, text=text, kind=kind)

    repos_list = [
        chunk("rag/src/semantic.py", "import chromadb\nclient = chromadb.PersistentClient(path)"),
        chunk("rag/src/api.py", "from fastapi import FastAPI\napp = FastAPI()"),
        chunk("rag/src/evaluate.py", 'def compute_recall(results, k):\n    """Evaluate retrieval: recall@k."""'),
        chunk("pacman/Dockerfile", "FROM python:3.12\nCMD python -m pacman", kind="config"),
        chunk("hackmy/backend/src/auth.py", "import jwt\ndef create_token(user): ..."),
        # words every repo has can't show anything: Makefile "clean" targets, "create" in most code
        *(chunk(f"{r}/Makefile", "clean:\n\trm -rf build", kind="config") for r in ("rag", "pacman", "hackmy")),
        *(chunk(f"{r}/src/main.py", "def create(): ...") for r in ("rag", "pacman", "hackmy")),
        chunk("rag/src/generate.py", "# feature creation happens upstream"),  # a plain word in one repo
    ]
    repos = RepoTokens.from_chunks(repos_list)
    cited_api = ["rag/src/models.py"]
    # the real case: recall@k is computed in evaluate.py, which wasn't cited for this requirement
    recall = "Add evaluation metrics: Implement and document recall@k and other relevant metrics in `api.py`."
    chroma = "ChromaDB Usage: Add code to use ChromaDB for storing embeddings in semantic.py."
    docker = "Add a Dockerfile to containerize the FastAPI app."  # the RAG repo has none; Pac-Man's doesn't count
    sql = "SQL: Add SQL queries to filter data in `__main__.py`."
    vague = "Add error handling to `api.py`."  # too vague to tell, so kept
    report = "Evaluation: report MRR for your retriever in the README."
    cleaning = "Add data cleaning steps to `index.py`."
    features = "Add feature creation logic in `generate.py`."
    steps = [recall, chroma, docker, sql, vague, report, cleaning, features]
    assert drop_shown_steps(steps, repos, cited_api) == [docker, sql, vague, report, cleaning, features]
    # a step naming another repo is checked against that repo
    assert drop_shown_steps(["JWT: add JWT handling in auth.py."], repos, cited_api) == []
    assert drop_shown_steps(["Add a Dockerfile to pacman."], repos, []) == []
    # the Pac-Man ghost AI doesn't make an agentic AI framework redundant
    pac = RepoTokens.from_chunks([chunk("pacman/src/ghost.py", "# ghost AI picks a target"), *repos_list[:3]])
    agentic = "Explore and implement an agentic AI framework or library in one of your projects."
    assert drop_shown_steps([agentic], pac, ["pacman/src/ghost.py"]) == [agentic]


def test_problem_areas_are_distinct_and_repeatable():
    from app.pipeline.pipeline import PROBLEM_AREAS, problem_areas

    first = problem_areas("Applied AI Intern", ["RAG", "Prompt Engineering"])
    assert len(set(first)) == 3 and set(first) <= set(PROBLEM_AREAS)
    assert first == problem_areas("Applied AI Intern", ["RAG", "Prompt Engineering"])  # cache-friendly


def test_citations_that_reject_themselves_are_dropped():
    from app.pipeline.pipeline import rejects_itself

    # the real case: Pac-Man ghost AI cited for "Agentic AI", with a note saying it isn't
    assert rejects_itself(
        "Your code in `42_Pac-Man` demonstrates basic AI behavior but does not involve agentic AI.", "Agentic AI"
    )
    assert rejects_itself("Your Makefile is unrelated to testing.", "Testing")
    # partial evidence that only misses a sub-part stays
    assert not rejects_itself("Your auth.py does not show role-based access control.", "Authentication")
    assert not rejects_itself("Your api.py defines API routes, but they are not explicitly for models.", "API")
    assert not rejects_itself("Your Makefile has Docker commands, but not explicit containerization.", "Docker")
    assert not rejects_itself("Your semantic.py shows you can store embeddings in ChromaDB.", "Vector Databases")
    # real notes from a live run: the cited code is about something else
    assert rejects_itself("Your `rank.py` focuses on retrieval, not data preprocessing.", "Data Preprocessing")
    assert rejects_itself("Your `parser.py` shows key-value parsing, but no feature creation.", "Feature Engineering")
    assert rejects_itself("Your `api.py` shows model retrieval, but no training of ML models.", "Model Training")
    assert rejects_itself("Your repo shows no evidence of agentic AI.", "Agentic AI")
    # ...while these are partial evidence and stay
    assert not rejects_itself("Your `index.py` shows BM25 indexing, but no data cleaning steps.", "Data Preprocessing")
    assert not rejects_itself("Your semantic.py has ChromaDB setup, but lacks explicit RAG use.", "RAG")
    assert not rejects_itself("Your API has routes, but no API tests.", "API Development")
    assert not rejects_itself("Your repo shows not only FastAPI but also Docker.", "Docker")


async def test_self_rejecting_citation_leaves_a_gap(monkeypatch):
    from app.config import Settings
    from app.pipeline.llm_schemas import Citation, JobUnderstanding, Requirement, SkillJudgement, SkillJudgements
    from app.rag.chunker import Chunk

    class OneShot:
        async def structured(self, schema, system, user, temperature=0.0, *, task=None):
            return SkillJudgements(
                skills=[
                    SkillJudgement(
                        number=1,
                        tier=2,
                        coverage="Your work shows AI, but no agentic systems.",
                        citations=[Citation(chunk_id="c1", note="Your Pac-Man ghosts do not involve agentic AI.")],
                        next_steps=["Agent loop: build a tool-calling agent with LangGraph in a new repo."],
                    )
                ]
            )

    pipeline = Pipeline.__new__(Pipeline)
    pipeline.llm = OneShot()
    pipeline.settings = Settings(_env_file=None)
    requirement = Requirement(
        name="Agentic AI", requirement="Build agentic AI systems", keywords=["agent"], level="core"
    )
    job = JobUnderstanding(title="Applied AI Intern", niche="AI", seniority="entry", requirements=[requirement])
    chunk = Chunk(
        id="c1",
        doc_id=1,
        source="GitHub",
        url="u",
        title="42_Pac-Man/src/client/entities.py",
        text="def target(self): # ghost AI personality",
        kind="code",
    )
    [skill] = await pipeline._assess_batch(job, [(requirement, [chunk])])
    assert skill.tier == 1 and skill.evidence == [] and skill.coverage == "No matching evidence"
    assert skill.next_steps  # still says what to build


async def test_deep_scan_indexes_the_picked_repos_code(respx_mock, db, settings, fake_llm):
    from conftest import mock_github_code
    mock_github(respx_mock)
    mock_github_code(respx_mock)
    row = await run(
        db, settings, fake_llm,
        AnalysisInput(profiles=["https://github.com/aisyah-dev"], job="Junior ML Engineer. Python, FastAPI, Docker.",
                      source="demo", repos=["ml-starter", "forked"]),
    )
    assert row["status"] == "done", row["error"]
    chunks = db.get_chunks("a1")
    assert {("code", "ml-starter/app/serve.py"), ("config", "ml-starter/Dockerfile")} <= {(c["kind"], c["title"]) for c in chunks}
    assert not any("node_modules" in c["title"] for c in chunks)
    assert any("forks aren't your own work" in w for w in row["warnings"])


async def test_deep_scan_without_a_github_link_is_a_warning(respx_mock, db, settings, fake_llm):
    row = await run(
        db, settings, fake_llm,
        AnalysisInput(profiles=[], job="Junior ML Engineer", source="demo", repos=["ml-starter"],
                      resume=("cv.txt", b"Built a pandas data pipeline and a FastAPI prediction service.")),
    )
    assert row["status"] == "done", row["error"]
    assert any("needs your GitHub profile link" in w for w in row["warnings"])

"""The /api routes for the DeveloperTangan frontend (frontend/src/lib/api.ts): the same contract the old
backend/ served. Analyses run as in-process asyncio tasks and are polled, so run a single uvicorn worker.

Errors on /api use FastAPI's `{"detail": "..."}` (what the frontend reads); /v1 keeps `{"error": {...}}`.
"""

import asyncio
import os
import time
import uuid
from typing import Literal

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile

from app.auth import LINKS_PER_USER, OptionalSession, usable_links
from app.jobs.market import NICHE_QUERIES, market_view, refresh_market
from app.jobs.market import is_stale as market_is_stale
from app.parsers import ParserError
from app.parsers.github import SCAN_REPOS
from app.pipeline.pipeline import STAGE_LABELS, STAGES, AnalysisInput
from app.pipeline.result import AnalysisCreated, AnalysisStatus, StageStatus
from app.scrapers.registry import MAX_PROFILES, RETIRED_PLATFORMS
from app.supply import is_stale as supply_is_stale
from app.supply import refresh_supply
from app.supply.github import NICHE_LANGUAGES

router = APIRouter(prefix="/api", tags=["frontend"])
MAX_RESUME_BYTES = 5 * 1024 * 1024
RESUME_TYPES = (".pdf", ".docx", ".txt", ".md")
INTERNAL_STATIC = ("resources", "demo_jobs")  # catalogs the pipeline uses; not served
MAX_PICKED_REPOS = 30  # a sanity limit on the form; the scan itself reads at most SCAN_REPOS of them
MIN_MANUAL_REFRESH_SECONDS = 3600  # the Explore map's refresh buttons: at most one forced refresh an hour


def _market_off(settings) -> str | None:
    """Why live demand is off, or None when it's on. DATA_SOURCE=demo (e.g. the free Render deploy, whose /tmp database
    is wiped on every restart) must not spend 12 SerpAPI searches each time the service wakes up."""
    if not settings.serpapi_key:
        return "Live market data is off: the server has no SERPAPI_KEY."
    if settings.default_source == "demo":
        return "Live market data is off: the server runs on demo data (DATA_SOURCE=demo)."
    return None


@router.get("/health")
async def health(request: Request) -> dict:
    state = request.app.state
    settings, llm = state.settings, state.llm
    tasks = ("understand", "assess", "projects", "rank_jobs")
    return {
        "status": "ok",
        "llm": {
            "configured": all(llm.available(t) for t in tasks),
            "providers": {t: llm.labels(t) for t in tasks},
            "config_problems": state.services.ai.config_problems,
        },
        "data_source": settings.default_source,
        "serpapi_configured": bool(settings.serpapi_key),
        "kaggle_configured": settings.kaggle_configured or bool(os.getenv("KAGGLE_API_TOKEN")),
        "github_token_configured": bool(settings.github_token or os.getenv("GITHUB_TOKEN")),
    }


@router.get("/static")
async def static_data(request: Request) -> dict:
    """Seeded app data (seed/static.json) in the shape the frontend expects, minus the canned assessments."""
    data = {k: v for k, v in request.app.state.db.all_static().items() if not k.startswith("_")}
    for key in INTERNAL_STATIC:
        data.pop(key, None)
    data["retired_platforms"] = list(RETIRED_PLATFORMS)
    return data


@router.post("/analyze", status_code=202, response_model=AnalysisCreated)
async def analyze(
    request: Request,
    profiles: str = Form(""),
    job: str = Form(...),
    location: str = Form("all"),
    resume: UploadFile | None = File(None),
    source: Literal["demo", "live"] | None = Form(None, description="Jobs: live (SerpAPI) or demo (seeded). "
                                                                    "Default: DATA_SOURCE"),
    repos: str = Form("", description="Deep scan: newline-separated names of your GitHub repos to read, code "
                                      "included (needs a GitHub profile link). Empty: read your repos' READMEs "
                                      "and stats only"),
    session: OptionalSession = None,
) -> AnalysisCreated:
    """With a valid `Authorization: Bearer <token>`, the profile links are also saved to your account
    (GET /api/me/links). Without one, or with an expired one, the analysis runs anonymously."""
    lines = [line.strip() for line in profiles.splitlines() if line.strip()]
    has_resume = resume is not None and bool(resume.filename)
    if not lines and not has_resume:
        raise HTTPException(422, "Add at least one public profile link or a resume.")
    if len(lines) > MAX_PROFILES:
        raise HTTPException(422, f"Add at most {MAX_PROFILES} profile links.")
    if not job.strip():
        raise HTTPException(422, "Add a target job or a short description of the role.")
    picked = list(dict.fromkeys(name.strip() for name in repos.splitlines() if name.strip()))
    if len(picked) > MAX_PICKED_REPOS:
        raise HTTPException(422, f"Pick at most {MAX_PICKED_REPOS} repos to deep-scan.")

    resume_payload = None
    if has_resume:
        if not resume.filename.lower().endswith(RESUME_TYPES):
            raise HTTPException(422, "Upload your resume as a PDF, DOCX or TXT file.")
        data = await resume.read(MAX_RESUME_BYTES + 1)
        if len(data) > MAX_RESUME_BYTES:
            raise HTTPException(413, "Resume must be 5 MB or smaller.")
        resume_payload = (resume.filename, data)

    state = request.app.state
    if session is not None and (links := usable_links(lines)):
        state.db.touch_links(session.user["id"], links, keep=LINKS_PER_USER)
    state.db.purge_expired(state.settings.session_ttl_hours)
    analysis_id = uuid.uuid4().hex
    state.db.create_analysis(analysis_id)
    inp = AnalysisInput(lines, job, location, resume_payload, source or state.settings.default_source, picked)
    task = asyncio.create_task(state.pipeline.run(analysis_id, inp))
    state.tasks.add(task)  # keep a reference so the task is not garbage-collected
    task.add_done_callback(state.tasks.discard)
    return AnalysisCreated(id=analysis_id)


@router.get("/github/repos")
async def github_repos(user: str, request: Request) -> dict:
    """Your public GitHub repos (not archived; forks flagged), most recently pushed first, so you can pick which
    ones a deep scan reads. `user` is a username or a profile link."""
    try:
        repos = await request.app.state.services.github.list_repos(user)
    except ParserError as exc:
        raise HTTPException(exc.status if exc.status in (404, 422, 429) else 502, str(exc)) from exc
    return {"repos": repos, "scan_limit": SCAN_REPOS}


@router.get("/analyze/{analysis_id}", response_model=AnalysisStatus)
async def analysis_status(analysis_id: str, request: Request) -> AnalysisStatus:
    row = request.app.state.db.get_analysis(analysis_id)
    if row is None:
        raise HTTPException(404, "Analysis not found or expired.")
    keys = [key for key, _ in STAGES]
    current = keys.index(row["stage"]) if row["stage"] in keys else (len(keys) if row["status"] == "done" else -1)
    stages = [
        StageStatus(
            key=key,
            label=label,
            state="done" if i < current else "running" if i == current and row["status"] == "running" else "pending",
        )
        for i, (key, label) in enumerate(STAGES)
    ]
    return AnalysisStatus(
        id=analysis_id,
        status=row["status"],
        stage=row["stage"],
        stage_label=STAGE_LABELS.get(row["stage"]) if row["stage"] else None,
        stages=stages,
        warnings=row["warnings"],
        error=row["error"],
        result=row["result"],
    )


# ---- Explore map: live demand (SerpAPI postings) ---------------------------------------------------------------


def _start_market_refresh(state) -> None:
    if state.market_task and not state.market_task.done():
        return
    niches = [niche["name"] for niche in state.db.get_static("niches") or []]
    state.market_task = asyncio.create_task(refresh_market(state.client, state.db, state.settings, niches))


@router.get("/market")
async def market(request: Request) -> dict:
    """Live postings behind the Explore map. Starts a background refresh when the snapshot is older than
    MARKET_REFRESH_DAYS (or missing); the response then says status="refreshing" and the client polls."""
    state = request.app.state
    settings = state.settings
    refreshing = bool(state.market_task and not state.market_task.done())
    off = _market_off(settings)
    if not off and not refreshing and market_is_stale(state.db.get_market(), settings):
        _start_market_refresh(state)
        refreshing = True
    view = market_view(state.db, settings)
    if off:
        status, message = "disabled", off
    elif refreshing:
        status, message = "refreshing", "Fetching live job postings…"
    else:
        status, message = ("ready" if view["postings"] else "empty"), None
    return {
        "status": status,
        "message": message,
        "refreshed_at": view["refreshed_at"],
        "refresh_days": settings.market_refresh_days,
        "searches_used": view["searches_used"],
        "warnings": view["warnings"],
        "niches": list(NICHE_QUERIES),
        "postings": view["postings"],
    }


@router.post("/market/refresh", status_code=202)
async def market_refresh(request: Request) -> dict:
    state = request.app.state
    if off := _market_off(state.settings):
        raise HTTPException(400, off)
    snapshot = state.db.get_market()
    if snapshot and time.time() - snapshot["refreshed_at"] < MIN_MANUAL_REFRESH_SECONDS:
        raise HTTPException(429, "The market was refreshed less than an hour ago; try again later.")
    _start_market_refresh(state)
    return {"status": "refreshing"}


# ---- Explore map: talent supply (GitHub developers + OpenDOSM workforce) -----------------------------------------


def _start_supply_refresh(state) -> None:
    if state.supply_task and not state.supply_task.done():
        return
    states = state.db.get_static("states") or []
    state.supply_task = asyncio.create_task(refresh_supply(state.client, state.db, state.settings, states))


@router.get("/supply")
async def supply(request: Request) -> dict:
    """Developer supply per state and niche (GitHub) with official workforce context (OpenDOSM). Starts a background
    refresh when the snapshot is older than SUPPLY_REFRESH_DAYS (or missing/incomplete); poll while "refreshing"."""
    state = request.app.state
    settings = state.settings
    refreshing = bool(state.supply_task and not state.supply_task.done())
    snapshot = state.db.get_supply()
    if not refreshing and supply_is_stale(snapshot, settings):
        _start_supply_refresh(state)
        refreshing = True
        snapshot = state.db.get_supply()
    snapshot = snapshot or {}
    github, workforce = snapshot.get("github"), snapshot.get("workforce")
    if refreshing:
        status, message = "refreshing", "Counting GitHub developers and loading OpenDOSM workforce figures…"
    elif github or workforce:
        status, message = "ready", None
    else:
        status, message = "empty", "Supply data couldn't be loaded; see the warnings."
    return {
        "status": status,
        "message": message,
        "refreshed_at": snapshot.get("refreshed_at"),
        "refresh_days": settings.supply_refresh_days,
        "progress": snapshot.get("progress") if refreshing else None,
        "warnings": snapshot.get("warnings", []),
        "niche_languages": NICHE_LANGUAGES,
        "github": github,
        "workforce": workforce,
    }


@router.post("/supply/refresh", status_code=202)
async def supply_refresh(request: Request) -> dict:
    state = request.app.state
    snapshot = state.db.get_supply()
    if (
        snapshot
        and snapshot.get("refreshed_at")
        and time.time() - snapshot["refreshed_at"] < MIN_MANUAL_REFRESH_SECONDS
    ):
        raise HTTPException(429, "Supply was refreshed less than an hour ago; try again later.")
    _start_supply_refresh(state)
    return {"status": "refreshing"}

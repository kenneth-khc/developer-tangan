import asyncio
import time
import uuid

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile

from app.jobs.market import NICHE_QUERIES, is_stale, market_view, refresh_market
from app.llm.client import ollama_status
from app.pipeline import STAGE_LABELS, STAGES, AnalysisInput
from app.schemas import AnalysisCreated, AnalysisStatus, StageStatus
from app.scrapers.registry import RETIRED_PLATFORMS
from app.supply import is_stale as supply_is_stale
from app.supply import refresh_supply
from app.supply.github import NICHE_LANGUAGES

router = APIRouter(prefix="/api")
MAX_RESUME_BYTES = 5 * 1024 * 1024
MAX_PROFILES = 12


@router.get("/health")
async def health(request: Request) -> dict:
    settings = request.app.state.settings
    return {
        "ollama": await ollama_status(settings),
        "serpapi_configured": bool(settings.serpapi_key),
        "kaggle_configured": settings.kaggle_configured,
        "github_token_configured": bool(settings.github_token),
        "playwright_enabled": settings.playwright_enabled,
    }


@router.get("/static")
async def static_data(request: Request) -> dict:
    """Seeded app data in the same shape the frontend used as MOCK (minus canned assessments)."""
    data = {k: v for k, v in request.app.state.db.all_static().items() if not k.startswith("_")}
    data.pop("resources", None)  # internal catalog for the pipeline
    data["retired_platforms"] = list(RETIRED_PLATFORMS)
    return data


@router.post("/analyze", status_code=202, response_model=AnalysisCreated)
async def analyze(
    request: Request,
    profiles: str = Form(...),
    job: str = Form(...),
    location: str = Form("all"),
    resume: UploadFile | None = File(None),
) -> AnalysisCreated:
    lines = [line.strip() for line in profiles.splitlines() if line.strip()]
    if not lines:
        raise HTTPException(422, "Add at least one public profile link.")
    if len(lines) > MAX_PROFILES:
        raise HTTPException(422, f"Add at most {MAX_PROFILES} profile links.")
    if not job.strip():
        raise HTTPException(422, "Add a target job or a short description of the role.")

    resume_payload = None
    if resume is not None and resume.filename:
        data = await resume.read(MAX_RESUME_BYTES + 1)
        if len(data) > MAX_RESUME_BYTES:
            raise HTTPException(413, "Resume must be 5 MB or smaller.")
        resume_payload = (resume.filename, data)

    state = request.app.state
    state.db.purge_expired(state.settings.session_ttl_hours)
    analysis_id = uuid.uuid4().hex
    state.db.create_analysis(analysis_id)
    task = asyncio.create_task(state.pipeline.run(analysis_id, AnalysisInput(lines, job, location, resume_payload)))
    state.tasks.add(task)  # keep a reference so the task is not garbage-collected
    task.add_done_callback(state.tasks.discard)
    return AnalysisCreated(id=analysis_id)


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


# ---- Explore map: live market (demand) -------------------------------------------------------------

MIN_MANUAL_REFRESH_SECONDS = 3600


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
    if settings.serpapi_key and not refreshing and is_stale(state.db.get_market(), settings):
        _start_market_refresh(state)
        refreshing = True
    view = market_view(state.db, settings)
    if not settings.serpapi_key:
        status, message = "disabled", "Live market data is off: set SERPAPI_KEY in backend/.env."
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
    if not state.settings.serpapi_key:
        raise HTTPException(400, "Set SERPAPI_KEY in backend/.env first.")
    snapshot = state.db.get_market()
    if snapshot and time.time() - snapshot["refreshed_at"] < MIN_MANUAL_REFRESH_SECONDS:
        raise HTTPException(429, "The market was refreshed less than an hour ago; try again later.")
    _start_market_refresh(state)
    return {"status": "refreshing"}


# ---- Explore map: talent supply (GitHub developers + OpenDOSM workforce) ------------------------------------------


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

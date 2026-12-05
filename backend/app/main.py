"""HTTP API for other programs (and the Swagger UI at /docs).

Run:  uvicorn app.main:app --reload

Every endpoint lives under /v1. Analyze comes in two forms with the same result:
  POST /v1/analyze        multipart/form-data: easiest when uploading a resume file
  POST /v1/analyze/json   application/json: easiest from code (resume as base64 or plain text)

Profile sources (each takes a username or a profile link): GitHub, GitLab, Stack Overflow,
Codeforces, Hugging Face, Kaggle, up to 5 websites, and a resume (PDF/DOCX/TXT).

Optional environment variables:
  GITHUB_TOKEN   raises GitHub's rate limit from 60 to 5,000 requests/hour
  GITLAB_TOKEN   higher GitLab rate limits
  STACKEXCHANGE_KEY  raises Stack Overflow's limit from 300 to 10,000 requests/day
  KAGGLE_USERNAME, KAGGLE_KEY  required for Kaggle (Kaggle → Settings → API → Create New Token)
  API_KEYS       comma-separated keys; when set, /v1/* requires the header  X-API-Key: <key>
  CORS_ORIGINS   comma-separated origins allowed to call the API from a browser (e.g. http://localhost:3000)
  LLM_PROVIDERS  enables AI mode ("mode": "ai") with free cloud models, e.g. LLM_PROVIDERS=groq plus
                 GROQ_API_KEY. See app/llm/config.py for every provider and setting.
"""

import asyncio
import base64
import binascii
import hmac
import os
import re
from contextlib import asynccontextmanager
from typing import Annotated, Literal

import httpx

from app.config import get_settings, load_env

load_env()  # .env → the environment, before anything reads it (os.getenv below and in the parsers)

from fastapi import APIRouter, Depends, FastAPI, File, Form, Request, Security, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.security import APIKeyHeader
from pydantic import BaseModel, Field, field_validator, model_validator
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.ai import AIEngine, AIError
from app.job import parse_job
from app.models import AIUsage, Analysis, FitReport, JobRequirements, Profile, SourceProfile
from app.parsers import ParserError
from app.parsers.codeforces import CodeforcesParser
from app.parsers.github import GitHubParser
from app.parsers.gitlab import GitLabParser
from app.parsers.huggingface import HuggingFaceParser
from app.parsers.kaggle import KaggleParser
from app.parsers.kaggle import credentials as kaggle_credentials
from app.parsers.stackoverflow import StackOverflowParser
from app.parsers.resume import parse_resume, parse_resume_text
from app.parsers.website import PROFILE_LINKS, WebsiteParser
from app.scoring import merge_profiles, score_fit
from app.db import Database
from app.llm.client import LLM
from app.pipeline.pipeline import Pipeline
from app.seed.seed import seed
from app.auth import router as auth_router
from app.web import router as web_router

API_VERSION = "1"
MAX_URLS = 5
MAX_RESUME_BYTES = 5_000_000
TITLE_LEN = (2, 200)
DESCRIPTION_LEN = (50, 50_000)  # a real posting; "SWE" is not a description


# ---------- errors: one shape for every failure ----------

class ApiError(Exception):
    """Error body is always {"error": {"code", "message", "details"}}."""

    def __init__(self, status: int, code: str, message: str, details=None):
        self.status, self.code, self.message, self.details = status, code, message, details


def _error(status: int, code: str, message: str, details=None) -> JSONResponse:
    return JSONResponse({"error": {"code": code, "message": message, "details": details}}, status_code=status)


class ErrorBody(BaseModel):
    code: str = Field(examples=["invalid_request"])
    message: str
    details: object | None = None


class ErrorResponse(BaseModel):
    error: ErrorBody


ERRORS = {
    400: {"model": ErrorResponse, "description": "Bad input (e.g. no profile source given)"},
    401: {"model": ErrorResponse, "description": "Missing or wrong X-API-Key (only when API_KEYS is set)"},
    422: {"model": ErrorResponse, "description": "Validation failed or a source couldn't be parsed"},
    429: {"model": ErrorResponse, "description": "GitHub rate limit hit; set GITHUB_TOKEN"},
    502: {"model": ErrorResponse, "description": "An upstream service (GitHub, a website) failed"},
}


# ---------- app & services ----------

# (source key, request field, display name). Every source takes a username or a profile link.
PLATFORMS = [
    ("github", "github_username", "GitHub"),
    ("gitlab", "gitlab_username", "GitLab"),
    ("stackoverflow", "stackoverflow_user", "Stack Overflow"),
    ("codeforces", "codeforces_handle", "Codeforces"),
    ("huggingface", "huggingface_username", "Hugging Face"),
    ("kaggle", "kaggle_username", "Kaggle"),
]


class Services:
    def __init__(self, client: httpx.AsyncClient, ai: AIEngine | None = None):
        self.ai = ai or AIEngine(client)
        self.github = GitHubParser(client)
        self.website = WebsiteParser(client)
        self.platforms = {
            "github": self.github, "gitlab": GitLabParser(client), "stackoverflow": StackOverflowParser(client),
            "codeforces": CodeforcesParser(client), "huggingface": HuggingFaceParser(client),
            "kaggle": KaggleParser(client),
        }


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    db = Database(settings.db_path)
    seed(db)
    db.purge_expired(settings.session_ttl_hours)
    async with httpx.AsyncClient(timeout=settings.http_timeout, follow_redirects=True,
                                 headers={"User-Agent": settings.user_agent}) as client:
        services = Services(client)
        llm = LLM(services.ai.chains, services.ai.runner, db, settings.session_ttl_hours)
        app.state.services, app.state.settings, app.state.db, app.state.llm = services, settings, db, llm
        app.state.pipeline = Pipeline(db, settings, llm, client, services)
        app.state.tasks = set()
        # the Explore map's background refreshes (/api/market, /api/supply)
        app.state.client, app.state.market_task, app.state.supply_task = client, None, None
        try:
            yield
        finally:
            for task in [*app.state.tasks, app.state.market_task, app.state.supply_task]:
                if task:
                    task.cancel()
            db.close()


app = FastAPI(
    title="Profile ↔ Job Fit Analyzer",
    description="Parses GitHub, websites and resumes into one profile and scores it against a job "
                "(title + description). `/v1` is for programs: all its errors return "
                "`{\"error\": {code, message, details}}`. `/api` is the DeveloperTangan frontend's API "
                "(async analysis with progress, the RAG pipeline); its errors return `{\"detail\": message}`.",
    version=f"{API_VERSION}.0.0",
    lifespan=lifespan,
)

if origins := get_settings().origins:
    app.add_middleware(CORSMiddleware, allow_origins=origins, allow_methods=["*"], allow_headers=["*"])


def _frontend(request: Request) -> bool:
    """/api (the frontend) gets FastAPI-style {"detail": "..."} errors; everything else the {"error": {...}} shape."""
    return request.url.path.startswith("/api/") or request.url.path == "/api"


@app.exception_handler(ApiError)
async def _api_error(request: Request, e: ApiError):
    if _frontend(request):
        return JSONResponse({"detail": e.message}, status_code=e.status)
    return _error(e.status, e.code, e.message, e.details)


@app.exception_handler(RequestValidationError)
async def _validation_error(request: Request, e: RequestValidationError):
    details = [{"field": ".".join(str(x) for x in err["loc"][1:]) or None, "message": err["msg"]} for err in e.errors()]
    msg = "; ".join(f"{d['field']}: {d['message']}" if d["field"] else d["message"] for d in details)
    if _frontend(request):
        return JSONResponse({"detail": msg}, status_code=422)
    return _error(422, "invalid_request", msg, details)


@app.exception_handler(StarletteHTTPException)
async def _http_error(request: Request, e: StarletteHTTPException):
    if _frontend(request):
        return JSONResponse({"detail": str(e.detail)}, status_code=e.status_code, headers=e.headers)
    return _error(e.status_code, {404: "not_found", 405: "method_not_allowed"}.get(e.status_code, "http_error"),
                  str(e.detail))


def get_services(request: Request) -> Services:
    return request.app.state.services


_api_key_header = APIKeyHeader(name="X-API-Key", auto_error=False)


def require_api_key(key: Annotated[str | None, Security(_api_key_header)]) -> None:
    keys = [k.strip() for k in os.getenv("API_KEYS", "").split(",") if k.strip()]
    if keys and not (key and any(hmac.compare_digest(key, k) for k in keys)):
        raise ApiError(401, "unauthorized", "Missing or invalid X-API-Key header")


v1 = APIRouter(prefix="/v1", dependencies=[Depends(require_api_key)], responses=ERRORS)


# ---------- input normalisation ----------

def clean(value: str | None) -> str | None:
    """Treat blanks and Swagger UI's "string" placeholder as not provided."""
    value = (value or "").strip()
    return None if value in ("", "string") else value


def require_job(title: str | None, description: str | None) -> tuple[str, str]:
    title, description = clean(title), clean(description)
    problems = []
    if not title:
        problems.append({"field": "job_title", "message": "required"})
    elif not TITLE_LEN[0] <= len(title) <= TITLE_LEN[1]:
        problems.append({"field": "job_title", "message": f"must be {TITLE_LEN[0]}-{TITLE_LEN[1]} characters"})
    if not description:
        problems.append({"field": "job_description", "message": "required: paste the full job posting"})
    elif not DESCRIPTION_LEN[0] <= len(description) <= DESCRIPTION_LEN[1]:
        problems.append({"field": "job_description",
                         "message": f"must be {DESCRIPTION_LEN[0]}-{DESCRIPTION_LEN[1]} characters: paste the full job posting"})
    if problems:
        raise ApiError(422, "invalid_request", "; ".join(f"{p['field']}: {p['message']}" for p in problems), problems)
    return title, description


def split_urls(raw: str | list[str] | None) -> list[str]:
    items = raw if isinstance(raw, list) else re.split(r"[\s,]+", raw or "")
    return [u for u in (clean(x) for x in items) if u]


# ---------- core ----------

async def build_profile(
    services: Services, handles: dict[str, str | None], website_urls: list[str],
    resume: tuple[bytes, str] | None = None, resume_text: str | None = None, follow_links: bool = True,
    parts_out: list[SourceProfile] | None = None,
) -> Profile:
    """`handles` maps a source key ("github", "kaggle"...) to a username or profile link. `parts_out`, if given,
    receives each source's own SourceProfile (the /api pipeline turns them into documents)."""
    handles = {k: v for k, v in ((k, clean(v)) for k, v in handles.items()) if v}
    if len(website_urls) > MAX_URLS:
        raise ApiError(400, "too_many_urls", f"At most {MAX_URLS} website URLs")
    if not (handles or website_urls or resume or resume_text):
        fields = ", ".join(f for _, f, _ in PLATFORMS)
        raise ApiError(400, "no_sources", f"Provide at least one source: a resume, website_urls, or one of {fields}")

    tasks: dict[str, object] = {}
    for key, value in handles.items():
        tasks[f"{key}:{value}"] = services.platforms[key].parse(value)
    for u in website_urls:
        tasks[f"website:{u}"] = services.website.parse(u)
    if resume:
        data, filename = resume
        tasks[f"resume:{filename}"] = asyncio.to_thread(parse_resume, data, filename)
    elif resume_text:
        tasks["resume:text"] = asyncio.to_thread(parse_resume_text, resume_text, "resume.txt")

    results = await asyncio.gather(*tasks.values(), return_exceptions=True)
    parts: list[SourceProfile] = []
    errors: list[tuple[str, ParserError]] = []
    for name, res in zip(tasks, results):
        if isinstance(res, ParserError):
            errors.append((name, res))
        elif isinstance(res, BaseException):
            raise res
        else:
            parts.append(res)

    # A personal site often links to profiles the user didn't type in: follow those.
    if follow_links:
        found = {}
        for key, _, name in PLATFORMS:
            if key in handles or (key == "kaggle" and not kaggle_credentials()):
                continue
            link = next((p.links[key] for p in parts if p.source == "website" and key in p.links), None)
            if link and PROFILE_LINKS[key].match(link):
                found[key] = (link, name)
        results = await asyncio.gather(*(services.platforms[k].parse(link) for k, (link, _) in found.items()),
                                       return_exceptions=True)
        for (key, (link, name)), res in zip(found.items(), results):
            if isinstance(res, ParserError):
                errors.append((f"{key}:{link} (discovered)", res))
            elif isinstance(res, BaseException):
                raise res
            else:
                res.warnings.append(f"{name} profile {res.identifier} was discovered from a linked website")
                parts.append(res)

    if not parts:  # every source failed: report each one
        status = max(e.status for _, e in errors)
        raise ApiError(status, "all_sources_failed", "None of the sources could be parsed",
                       {name: str(e) for name, e in errors})
    if parts_out is not None:
        parts_out.extend(parts)
    profile = merge_profiles(parts)
    profile.warnings = [f"{n} failed: {e}" for n, e in errors] + profile.warnings
    return profile


Mode = Literal["rules", "ai"]
MODE_HINT = ("rules (default): fast, free and deterministic. ai: a cloud model (configured on the server, free tiers "
             "by default) reads the job, judges the evidence and suggests projects; slower, and sends the job and "
             "profile details (not your name or contact details) to that provider. Any AI step that fails falls back "
             "to the rules; `analysis` in the result says what was used.")


async def analyze(services: Services, title: str, description: str, mode: Mode, profile_coro) -> FitReport:
    """Build the profile and score it. In AI mode the job is read by the model while the profiles are fetched."""
    analysis = Analysis(requested_mode=mode)
    ai = services.ai
    use_ai = mode == "ai"
    if use_ai and not ai.available():
        analysis.warnings.append("AI mode isn't set up on this server (no AI provider configured), so the rules "
                                 "were used")
        use_ai = False
    usage = AIUsage()

    def failed(step: str, e: AIError) -> None:
        analysis.warnings.append(f"{step} with AI failed ({e}); the rules were used instead")

    job_task = asyncio.create_task(ai.read_job(title, description, usage)) if use_ai else None
    try:
        profile = await profile_coro
    except BaseException:
        if job_task:
            job_task.cancel()
        raise

    job = None
    if job_task:
        try:
            job = await job_task
            analysis.ai_steps.append("read_job")
        except AIError as e:
            failed("Reading the job", e)
    job = job or parse_job(title, description)

    judgments = None
    if use_ai:
        try:
            judgments = await ai.judge(job, profile, usage)
            analysis.ai_steps.append("judge_evidence")
        except AIError as e:
            failed("Judging the evidence", e)
    report = score_fit(profile, job, judgments)

    if use_ai:
        try:
            report.project_ideas = await ai.project_ideas(report, usage)
            analysis.ai_steps.append("project_ideas")
        except AIError as e:
            analysis.warnings.append(f"Suggesting projects with AI failed ({e})")
    if report.project_ideas:  # the ideas replace the generic one-skill suggestions they cover
        covered = {s for idea in report.project_ideas for s in idea.skills}
        for m in report.skill_matches:  # "Tableau or Power BI" is covered by a Power BI project
            group = m.skill.split(" or ")
            if covered & set(group):
                covered |= set(group)
        steps = [st for st in report.narrative.next_steps
                 if not (st.priority in ("high", "stretch") and st.skill in covered)]
        report.narrative.next_steps = steps
        report.recommendations = ([f"Project idea ({i.difficulty}): {i.title}" for i in report.project_ideas]
                                  + [f"{st.title}: {st.how}" for st in steps])

    analysis.mode = "ai" if len(analysis.ai_steps) == 3 else "mixed" if analysis.ai_steps else "rules"
    if mode == "ai" and (usage.calls or usage.cached):
        analysis.usage = usage
        if any(label.startswith("mock/") for label in usage.providers.values()):
            analysis.warnings.append("The AI answers came from the mock provider: simple rules for demos, "
                                     "not a real model")
    report.analysis = analysis
    return report


async def read_upload(resume: UploadFile | None) -> tuple[bytes, str] | None:
    if resume is None or (not resume.filename and not resume.size):
        return None  # Swagger sends an empty file part when nothing is chosen
    data = await resume.read(MAX_RESUME_BYTES + 1)
    if len(data) > MAX_RESUME_BYTES:
        raise ApiError(413, "resume_too_large", "Resume file too large (max 5 MB)")
    return data, resume.filename or "resume"


# ---------- JSON request bodies ----------

class JobIn(BaseModel):
    title: str = Field(min_length=TITLE_LEN[0], max_length=TITLE_LEN[1], examples=["Backend Engineer"])
    description: str = Field(min_length=DESCRIPTION_LEN[0], max_length=DESCRIPTION_LEN[1],
                             examples=["Requirements\n- 3+ years of experience with Go or Python\n- PostgreSQL and "
                                       "Docker\nNice to have\n- Kubernetes"])

    @field_validator("title", "description")
    @classmethod
    def _not_placeholder(cls, v: str) -> str:
        if clean(v) is None:
            raise ValueError("required")
        return v.strip()


class ResumeIn(BaseModel):
    """Send the file as base64 (PDF/DOCX/TXT), or the plain text."""

    filename: str = Field("resume.txt", examples=["cv.pdf"], description="Extension decides the format")
    content_base64: str | None = Field(None, description="Base64 of the file bytes")
    text: str | None = Field(None, description="Plain-text resume, instead of content_base64")

    @model_validator(mode="after")
    def _one_of(self):
        if bool(self.content_base64) == bool(self.text):
            raise ValueError("give exactly one of content_base64 or text")
        return self

    def decoded(self) -> tuple[bytes, str] | None:
        if not self.content_base64:
            return None
        try:
            data = base64.b64decode(self.content_base64, validate=True)
        except (binascii.Error, ValueError) as e:
            raise ApiError(422, "invalid_request", "resume.content_base64 is not valid base64") from e
        if len(data) > MAX_RESUME_BYTES:
            raise ApiError(413, "resume_too_large", "Resume file too large (max 5 MB)")
        return data, self.filename


HANDLE_HINT = "Username or profile link"


class SourcesIn(BaseModel):
    github_username: str | None = Field(None, description=HANDLE_HINT, examples=["octocat"])
    gitlab_username: str | None = Field(None, description=HANDLE_HINT)
    stackoverflow_user: str | None = Field(
        None, description="Profile link (stackoverflow.com/users/<id>/<name>) or the numeric user ID",
        examples=["https://stackoverflow.com/users/22656/jon-skeet"])
    codeforces_handle: str | None = Field(None, description=HANDLE_HINT)
    huggingface_username: str | None = Field(None, description=HANDLE_HINT)
    kaggle_username: str | None = Field(None, description=HANDLE_HINT + " (needs Kaggle set up on the server)")
    website_urls: list[str] = Field(default_factory=list, max_length=MAX_URLS, examples=[["https://example.dev"]])
    resume: ResumeIn | None = None
    follow_links: bool = Field(True, description="Also read profiles (GitHub, Stack Overflow…) linked from a website")

    def handles(self) -> dict[str, str | None]:
        return {key: getattr(self, field) for key, field, _ in PLATFORMS}


class AnalyzeIn(SourcesIn):
    job: JobIn
    mode: Mode = Field("rules", description=MODE_HINT)


async def _profile_from_json(services: Services, body: SourcesIn) -> Profile:
    return await build_profile(
        services, body.handles(), split_urls(body.website_urls),
        resume=body.resume.decoded() if body.resume else None,
        resume_text=body.resume.text if body.resume else None,
        follow_links=body.follow_links,
    )


class FormSources(BaseModel):
    handles: dict[str, str | None]
    website_urls: list[str]
    resume: tuple[bytes, str] | None
    follow_links: bool


async def form_sources(
    github_username: Annotated[str | None, Form(description=HANDLE_HINT)] = None,
    gitlab_username: Annotated[str | None, Form(description=HANDLE_HINT)] = None,
    stackoverflow_user: Annotated[str | None, Form(description="Profile link or numeric user ID")] = None,
    codeforces_handle: Annotated[str | None, Form(description=HANDLE_HINT)] = None,
    huggingface_username: Annotated[str | None, Form(description=HANDLE_HINT)] = None,
    kaggle_username: Annotated[str | None, Form(description=HANDLE_HINT)] = None,
    website_urls: Annotated[str | None, Form(description="Comma or newline separated, max 5")] = None,
    resume: Annotated[UploadFile | None, File(description="PDF, DOCX or TXT, max 5 MB")] = None,
    follow_links: Annotated[bool, Form()] = True,
) -> FormSources:
    """The profile-source fields shared by the form endpoints."""
    values = locals()
    return FormSources(
        handles={key: values[field] for key, field, _ in PLATFORMS},
        website_urls=split_urls(website_urls), resume=await read_upload(resume), follow_links=follow_links,
    )


# ---------- endpoints ----------

@app.get("/health", tags=["meta"])
@app.get("/v1/health", tags=["meta"], include_in_schema=False)
def health(services: Annotated[Services, Depends(get_services)]):
    return {
        "status": "ok",
        "api_version": API_VERSION,
        "auth_required": bool(os.getenv("API_KEYS", "").strip()),
        "sources": [key for key, _, _ in PLATFORMS] + ["website", "resume"],
        "configured": {  # optional credentials: missing ones mean lower rate limits, or no Kaggle
            "github_token": bool(os.getenv("GITHUB_TOKEN")),
            "gitlab_token": bool(os.getenv("GITLAB_TOKEN")),
            "stackexchange_key": bool(os.getenv("STACKEXCHANGE_KEY")),
            "kaggle": kaggle_credentials() is not None,
            "ai": services.ai.available(),  # an AI provider is configured, for "mode": "ai"
        },
        "ai_providers": services.ai.describe(),  # per step: the providers tried, in order
        "ai_config_problems": services.ai.config_problems,
    }


@v1.post("/analyze", response_model=FitReport, tags=["analyze"])
async def analyze_form(
    services: Annotated[Services, Depends(get_services)],
    job_title: Annotated[str, Form(description="Required, e.g. 'Data Analyst Intern'")],
    job_description: Annotated[str, Form(description="Required: the full job posting text")],
    sources: Annotated[FormSources, Depends(form_sources)],
    mode: Annotated[Mode, Form(description=MODE_HINT)] = "rules",
):
    """Score a profile against a job. Needs job_title, job_description and at least one source.
    The result includes `narrative`: the report as readable paragraphs and next steps."""
    title, description = require_job(job_title, job_description)
    profile = build_profile(services, sources.handles, sources.website_urls,
                            resume=sources.resume, follow_links=sources.follow_links)
    return await analyze(services, title, description, mode, profile)


@v1.post("/analyze/json", response_model=FitReport, tags=["analyze"])
async def analyze_json(body: AnalyzeIn, services: Annotated[Services, Depends(get_services)]):
    """Same as /v1/analyze, as JSON. The resume is base64 (`content_base64`) or plain `text`."""
    return await analyze(services, body.job.title, body.job.description, body.mode,
                         _profile_from_json(services, body))


@v1.post("/profile", response_model=Profile, tags=["profile"])
async def profile_form(
    services: Annotated[Services, Depends(get_services)],
    sources: Annotated[FormSources, Depends(form_sources)],
):
    """Parse sources into one profile, without a job."""
    return await build_profile(services, sources.handles, sources.website_urls,
                               resume=sources.resume, follow_links=sources.follow_links)


@v1.post("/profile/json", response_model=Profile, tags=["profile"])
async def profile_json(body: SourcesIn, services: Annotated[Services, Depends(get_services)]):
    return await _profile_from_json(services, body)


@v1.post("/job/parse", response_model=JobRequirements, tags=["job"])
async def job_parse(job: JobIn, services: Annotated[Services, Depends(get_services)], mode: Mode = "rules"):
    """See how a job posting is read: required / any-of / preferred skills, years, seniority, degree.
    `?mode=ai` reads it with the configured AI model (`read_by` says which was used; AI failures fall back to the rules)."""
    if mode == "ai" and services.ai.available():
        try:
            return await services.ai.read_job(job.title, job.description, AIUsage())
        except AIError as e:
            fallback = parse_job(job.title, job.description)
            fallback.warnings.insert(0, f"Reading the job with AI failed because {e}; the rules were used instead")
            return fallback
    return parse_job(job.title, job.description)


app.include_router(v1)
app.include_router(web_router)
app.include_router(auth_router)

STATIC = os.path.join(os.path.dirname(__file__), "static")


@app.get("/", include_in_schema=False)
def web_ui():
    """A friendly web page for trying the API by hand. Programs should call /v1/* directly."""
    return FileResponse(os.path.join(STATIC, "index.html"))

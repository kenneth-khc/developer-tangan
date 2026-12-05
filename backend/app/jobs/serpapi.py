"""Live job postings from SerpAPI's Google Jobs engine, cached in SQLite to protect the free-tier quota.
Never fabricate postings: on any failure return no jobs plus a warning."""

import logging
import re
from dataclasses import dataclass

import httpx

from app.config import Settings
from app.db import Database
from app.scrapers.base import clip

log = logging.getLogger(__name__)
ENDPOINT = "https://serpapi.com/search.json"
BULLET_RE = re.compile(r"^\s*(?:[•●▪◦·\-\*–]|\d+[.)])\s+")
MAX_HIGHLIGHT_ITEMS = 8
# Google Jobs searches often take longer than the shared client's timeout (HTTP_TIMEOUT, 20 s): give them their own.
SEARCH_TIMEOUT = 45.0
# An empty answer is kept only briefly, so one unlucky search doesn't hide a query's jobs for JOB_CACHE_HOURS
# (24 h) but a query that really has none doesn't spend a search on every analysis either.
EMPTY_CACHE_SECONDS = 3600


# Section headings that Google Jobs often glues to the next word ("Key ResponsibilitiesDevelop ...").
HEADINGS = (
    "key responsibilities",
    "core responsibilities",
    "job responsibilities",
    "responsibilities",
    "duties",
    "job requirements",
    "key requirements",
    "minimum qualifications",
    "preferred qualifications",
    "qualifications",
    "requirements",
    "job description",
    "about the role",
    "about the job",
    "about us",
    "about the company",
    "what you['’]ll do",
    "what you['’]ll bring",
    "what you will do",
    "what you will bring",
    "what we offer",
    "who you are",
    "why join us",
    "nice to have",
    "benefits",
    "technical skills",
    "skills",
    "education & experience",
    "education and experience",
)
# Matched at a word start, or glued after a lowercase word when the heading itself is capitalised.
HEADING_GLUE_RE = re.compile(r"(?:(?<![A-Za-z])|(?<=[a-z])(?=[A-Z]))((?i:" + "|".join(HEADINGS) + r"))(?=[A-Z])")
# Inline "Label: value" fields glued to the previous value ("PuchongEmployment Type: Full-time").
FIELD_RE = re.compile(
    r"(?<=\S)(?=(?:Job Location|Location|Employment Type|Job Type|Experience|Salary|Working Hours|Work Mode):)"
)
# A flattened bullet list: sentences joined with no space ("...development.Understand customer ...").
# Also "...related field3+ years of experience" (an item glued to the next one starting with a number of years).
GLUED_SENTENCE_RE = re.compile(r"(?<=[a-z0-9)%])[.;](?=[A-Z])|(?<=[a-z])(?=\d+\+?\s*years?\b)")


def _split_glued(line: str) -> list[str]:
    """Turn one flattened line into a heading line plus bullet items where the glue is evident."""
    out: list[str] = []
    for piece in FIELD_RE.sub("\n", HEADING_GLUE_RE.sub("\n\\1\n", line)).split("\n"):
        piece = piece.strip()
        parts = [part.strip() for part in GLUED_SENTENCE_RE.split(piece) if part.strip()]
        if len(parts) >= 3:  # three or more glued sentences: it was a list
            out.extend("• " + part.rstrip(".") for part in parts)
        elif piece:
            out.append(". ".join(parts) if len(parts) == 2 else piece)
    return out


def clean_description(text: str, limit: int = 2500) -> str:
    """Normalise a scraped job description for display. Idempotent.

    Unifies bullets as "• ", recovers headings and list items that Google Jobs flattened, drops whitespace
    noise and keeps paragraph breaks ("\\n\\n") so the UI can render headings, paragraphs and lists."""
    lines: list[str] = []
    for raw in (text or "").replace("\r", "").split("\n"):
        line = re.sub(r"[ \t\u00a0]+", " ", raw).strip()
        if not line:
            if lines and lines[-1] != "":
                lines.append("")
            continue
        if BULLET_RE.match(line):
            line = "• " + BULLET_RE.sub("", line, count=1)
        if line.startswith("• "):
            lines.append(line)
            continue
        lines.extend(_split_glued(line))
    return clip("\n".join(lines).strip(), limit)


def normalize(raw: dict, default_location: str) -> dict:
    extensions = raw.get("detected_extensions") or {}
    apply = raw.get("apply_options") or []
    highlights = [
        {
            "title": h.get("title") or "Highlights",
            "items": [clip(i, 300) for i in (h.get("items") or [])][:MAX_HIGHLIGHT_ITEMS],
        }
        for h in raw.get("job_highlights") or []
        if h.get("items")
    ]
    return {
        "title": raw.get("title", "Untitled role"),
        "company": raw.get("company_name", "Unknown company"),
        "location": raw.get("location") or default_location,
        "salary": extensions.get("salary") or "Salary not listed",
        "description": clean_description(raw.get("description", "")),
        "url": (apply[0].get("link") if apply else None) or raw.get("share_link") or "",
        "highlights": highlights,
        "schedule": extensions.get("schedule_type") or "",
        "posted": extensions.get("posted_at") or "",
        "via": (raw.get("via") or "").removeprefix("via ").strip(),
        "remote": bool(extensions.get("work_from_home")),
    }


@dataclass
class Page:
    postings: list[dict]
    next_token: str | None
    warning: str | None


async def fetch_page(
    query: str, client: httpx.AsyncClient, settings: Settings, next_token: str | None = None, remote: bool = False
) -> Page:
    """One SerpAPI search (= one unit of quota). `remote`: work-from-home postings only."""
    params = {
        "engine": "google_jobs",
        "q": query,
        "location": settings.serpapi_location,
        "gl": "my",
        "hl": "en",
        "api_key": settings.serpapi_key,
    }
    if next_token:
        params["next_page_token"] = next_token
    if remote:
        params["ltype"] = "1"
    try:
        response = await client.get(ENDPOINT, params=params, timeout=SEARCH_TIMEOUT)
    except httpx.HTTPError as exc:
        return Page([], None, f"Could not reach SerpAPI: {exc.__class__.__name__}")
    if response.status_code == 401:
        return Page([], None, "SerpAPI rejected the key (check SERPAPI_KEY).")
    if response.status_code == 429:
        return Page([], None, "SerpAPI quota reached; live jobs are unavailable until it resets.")
    if response.status_code != 200:
        return Page([], None, f"SerpAPI error (HTTP {response.status_code}).")
    body = response.json()
    results = body.get("jobs_results") or []
    error = body.get("error") or ""
    if not results and error and "any results" not in error:  # e.g. "Your account has run out of searches."
        return Page([], None, f"SerpAPI: {error}")
    postings = [normalize(raw, settings.serpapi_location) for raw in results]
    return Page(postings, (body.get("serpapi_pagination") or {}).get("next_page_token"), None)


async def search_jobs(
    query: str, client: httpx.AsyncClient, db: Database, settings: Settings, remote: bool = False
) -> tuple[list[dict], str | None]:
    """Return (postings, warning) for an analysis. Cached per (query, location, remote)."""
    if not settings.serpapi_key:
        return [], "Live jobs are off: the server has no SERPAPI_KEY, so no live postings could be fetched."
    key = f"{query.strip().lower()}|{settings.serpapi_location.lower()}" + ("|remote" if remote else "")
    cached = db.get_job_cache(key, settings.job_cache_hours * 3600)
    if cached == [] and db.get_job_cache(key, EMPTY_CACHE_SECONDS) is None:
        cached = None  # an empty answer older than EMPTY_CACHE_SECONDS: search again
    if cached is not None:
        log.info("Job cache hit for %r", key)
        return cached, None if cached else f"No live job postings found for “{query}”."

    page = await fetch_page(query, client, settings, remote=remote)
    if page.warning:
        return [], page.warning
    db.set_job_cache(key, page.postings)
    if not page.postings:
        return [], f"No live job postings found for “{query}”."
    log.info("SerpAPI returned %d postings for %r", len(page.postings), query)
    return page.postings, None

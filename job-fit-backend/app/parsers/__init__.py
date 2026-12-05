import math
import re
from datetime import datetime, timezone

import httpx

from app.models import Evidence, EvidenceKind
from app.skills import extract_skills


class ParserError(Exception):
    """A source couldn't be parsed. `status` is the HTTP status the API should return."""

    def __init__(self, message: str, status: int = 422):
        super().__init__(message)
        self.status = status


def add_evidence(
    skills: dict[str, list[Evidence]], skill: str, source: str, kind: EvidenceKind, detail: str, weight: float,
    *, url: str | None = None, location: str | None = None, quote: str | None = None,
) -> None:
    quote = " ".join(quote.split())[:200] or None if quote else None
    skills.setdefault(skill, []).append(Evidence(source=source, kind=kind, detail=detail, weight=round(weight, 3),
                                                 url=url, location=location, quote=quote))


_SENTENCE = re.compile(r"(?<=[.!?])\s+|\n+")


def first_mention(text: str | None, skill: str) -> str | None:
    """The first sentence or line of `text` that mentions `skill`, to quote as evidence."""
    for part in _SENTENCE.split(text or ""):
        part = part.strip().lstrip("#>*-• ").strip()
        if part and skill in extract_skills(part):
            return part[:200]
    return None


def handle_from(value: str, url_pattern: re.Pattern, valid: re.Pattern, platform: str, example: str) -> str:
    """Accept a bare username or a profile link; return the username."""
    value = value.strip().removeprefix("@").rstrip("/")
    if m := url_pattern.search(value):
        value = m.group(1)
    elif "/" in value:
        raise ParserError(f"Not a {platform} profile link: {value!r}. Use e.g. {example}", 400)
    if not valid.fullmatch(value):
        raise ParserError(f"Invalid {platform} username: {value!r}", 400)
    return value


def parse_time(s: str | None) -> datetime | None:
    if not s:
        return None
    try:
        t = datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        return None
    return t if t.tzinfo else t.replace(tzinfo=timezone.utc)


def activity_weight(stars: int, last_active: datetime | None, now: datetime, tiny: bool = False) -> float:
    """How much a repo/project counts as evidence: base + popularity + recency."""
    popularity = min(1.0, math.log10(max(stars, 0) + 1) / 2)  # 100 stars → full marks
    age_years = (now - last_active).days / 365 if last_active else 99
    recency = 1.0 if age_years <= 1 else 0.5 if age_years <= 3 else 0.0
    return (0.6 + 0.2 * popularity + 0.2 * recency) * (0.6 if tiny else 1.0)


def request_failed(platform: str, e: httpx.HTTPError) -> "ParserError":
    """httpx timeouts and connection errors often have an empty message: name what happened instead."""
    if isinstance(e, httpx.TimeoutException):
        what = "timed out"
    elif isinstance(e, httpx.ConnectError):
        what = "couldn't connect"
    else:
        what = str(e) or type(e).__name__
    return ParserError(f"{platform} request failed: {what}", 502)


async def get_json(client: httpx.AsyncClient, url: str, platform: str, *, params=None, headers=None, auth=None,
                   not_found: str | None = None, allow_404: bool = False):
    """GET JSON from a platform API, mapping failures to ParserError with a useful message."""
    try:
        r = await client.get(url, params=params, headers={"User-Agent": "profile-analyzer-prototype", **(headers or {})},
                             auth=auth, timeout=20)
    except httpx.HTTPError as e:
        raise request_failed(platform, e) from e
    if r.status_code == 404:
        if allow_404:
            return None
        raise ParserError(not_found or f"{platform}: not found", 404)
    if r.status_code == 429 or (r.status_code == 403 and "rate" in r.text.lower()):
        raise ParserError(f"{platform} rate limit reached; try again later", 429)
    if r.status_code == 401:
        raise ParserError(f"{platform} rejected the server's credentials", 502)
    if r.status_code >= 400 and not (allow_404 and r.status_code == 400):
        raise ParserError(f"{platform} API error {r.status_code}", 502)
    try:
        return r.json()
    except ValueError as e:
        raise ParserError(f"{platform} returned invalid JSON", 502) from e

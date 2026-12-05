"""Developer supply from GitHub user search: public profiles per state, and per niche via their main language.

What it measures: GitHub accounts whose free-text profile location names a Malaysian state (or one of its main cities),
optionally narrowed by `language:`, which matches a user's predominant repository language. That is a proxy for
"developers who show their work publicly", the evidence this product reads, not a census of tech workers.

- Search has no OR across locations, so each state is a list of terms queried separately. Every later term excludes
  the earlier ones (`-location:Selangor`), so a profile saying "Petaling Jaya, Selangor" is counted once.
- Several `language:` qualifiers in one query are ORed, so each niche costs one query per term. Repeated `location:`
  qualifiers are ORed too, so a term can't be narrowed with `location:Malaysia`: ambiguous city names (George Town)
  are left out instead.
- Cybersecurity has no language signal, so it is reported as null (not measurable), never as 0.
- The search API allows 30 queries/min with GITHUB_TOKEN and 10 without; the refresh paces itself on the
  X-RateLimit headers and Retry-After.
"""

import asyncio
import logging
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass

import httpx

from app.config import Settings

log = logging.getLogger(__name__)

SEARCH_URL = "https://api.github.com/search/users"
MAX_RETRIES = 3

# Primary languages that indicate a niche. Disjoint across niches, so niche counts never double-count a profile.
# Python is left out on purpose: it is the main language of web, data and AI developers alike.
NICHE_LANGUAGES: dict[str, list[str] | None] = {
    "AI / Machine learning": ["Jupyter Notebook", "R"],
    "Web development": ["JavaScript", "TypeScript", "PHP", "Vue", "HTML", "CSS", "Svelte"],
    "Cybersecurity": None,  # no language marks security work
    "Cloud / DevOps": ["HCL", "Go", "Shell", "Nix"],
    "Data engineering": ["Scala", "PLpgSQL", "TSQL", "PLSQL"],
    "Game development": ["C#", "GDScript", "ShaderLab", "GLSL", "Lua"],
}


@dataclass(frozen=True)
class Term:
    phrase: str  # matched with location:"phrase"; must not be ambiguous outside Malaysia


# Each state: its name first, then big cities people write without the state. Names that contain the state already
# ("Johor Bahru", "Kuala Terengganu") are covered by the state term.
STATE_TERMS: dict[str, list[Term]] = {
    "Kuala Lumpur": [Term("Kuala Lumpur")],
    "Selangor": [
        Term("Selangor"),
        Term("Petaling Jaya"),
        Term("Shah Alam"),
        Term("Cyberjaya"),
        Term("Subang"),
        Term("Puchong"),
    ],
    "Penang": [
        Term("Penang"),
        Term("Pulau Pinang"),
        Term("Bayan Lepas"),
    ],
    "Johor": [Term("Johor")],
    "Perak": [Term("Perak"), Term("Ipoh")],
    "Kedah": [Term("Kedah"), Term("Alor Setar"), Term("Sungai Petani")],
    "Kelantan": [Term("Kelantan"), Term("Kota Bharu")],
    "Melaka": [Term("Melaka"), Term("Malacca")],
    "Negeri Sembilan": [Term("Negeri Sembilan"), Term("Seremban")],
    "Pahang": [Term("Pahang"), Term("Kuantan")],
    "Perlis": [Term("Perlis"), Term("Kangar")],
    "Sabah": [Term("Sabah"), Term("Kota Kinabalu")],
    "Sarawak": [Term("Sarawak"), Term("Kuching"), Term("Miri")],
    "Terengganu": [Term("Terengganu")],
    "Putrajaya": [Term("Putrajaya")],
    "Labuan": [Term("Labuan")],
}


def _quote(phrase: str) -> str:
    return f'"{phrase}"' if " " in phrase else phrase


def location_queries(terms: list[Term]) -> list[str]:
    """One query per term; each excludes the terms before it so profiles are counted once."""
    queries = []
    for index, term in enumerate(terms):
        parts = [f"location:{_quote(term.phrase)}"]
        parts += [f"-location:{_quote(earlier.phrase)}" for earlier in terms[:index]]
        queries.append(" ".join(parts))
    return queries


def niche_query(base: str, languages: list[str]) -> str:
    return base + "".join(f" language:{_quote(language)}" for language in languages)


def plan(states: list[str]) -> list[tuple[str, str | None, str]]:
    """(state, niche or None for the total, query) for every search a full refresh makes."""
    searches = []
    for state in states:
        for base in location_queries(STATE_TERMS.get(state, [Term(state)])):
            searches.append((state, None, f"type:user {base}"))
            for niche, languages in NICHE_LANGUAGES.items():
                if languages:
                    searches.append((state, niche, f"type:user {niche_query(base, languages)}"))
    return searches


class SearchFailed(Exception):
    pass


class GitHubSearch:
    """Paced user-search counts (per_page=1: only total_count is read)."""

    def __init__(
        self, client: httpx.AsyncClient, settings: Settings, sleep: Callable[[float], Awaitable] = asyncio.sleep
    ):
        self.client = client
        self.sleep = sleep
        self.headers = {"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"}
        if settings.github_token:
            self.headers["Authorization"] = f"Bearer {settings.github_token}"
        self.remaining: int | None = None
        self.reset_at = 0.0

    async def count(self, query: str) -> int:
        for attempt in range(MAX_RETRIES + 1):
            if self.remaining == 0:
                await self.sleep(max(0.0, self.reset_at - time.time()) + 1)
            try:
                response = await self.client.get(SEARCH_URL, params={"q": query, "per_page": 1}, headers=self.headers)
            except httpx.HTTPError as error:  # network blips (DNS, resets) shouldn't end a 20-minute refresh
                if attempt == MAX_RETRIES:
                    raise SearchFailed(f"GitHub search failed: {error}") from error
                await self.sleep(10 * (attempt + 1))
                continue
            self.remaining = _int(response.headers.get("x-ratelimit-remaining"))
            self.reset_at = float(response.headers.get("x-ratelimit-reset") or 0)
            if response.status_code in (403, 429):  # rate limited (primary or secondary)
                retry_after = response.headers.get("retry-after")
                wait = float(retry_after) if retry_after else max(0.0, self.reset_at - time.time()) + 1
                await self.sleep(min(wait, 120))
                self.remaining = None
                continue
            if response.status_code != 200:
                raise SearchFailed(f"GitHub search returned {response.status_code}")
            return int(response.json().get("total_count") or 0)
        raise SearchFailed("GitHub search stayed rate-limited; try again later.")


def _int(value: str | None) -> int | None:
    try:
        return int(value) if value is not None else None
    except ValueError:
        return None


async def count_developers(
    client: httpx.AsyncClient,
    settings: Settings,
    states: list[str],
    on_progress: Callable[[dict, int, int], None] | None = None,
    sleep: Callable[[float], Awaitable] = asyncio.sleep,
) -> dict:
    """Counts per state ({total, niches: {name: count | None}}), plus Malaysia overall. Calls on_progress(result, done,
    total) after each search (a state appears in `result` once complete), so a first refresh shows while it runs."""
    search = GitHubSearch(client, settings, sleep)
    searches = plan(states)
    result: dict = {
        "states": {},
        "malaysia": None,
        "niche_languages": NICHE_LANGUAGES,
        "terms": {state: [t.phrase for t in STATE_TERMS.get(state, [Term(state)])] for state in states},
        "queries": 0,
        "complete": False,
        "token": bool(settings.github_token),
        "error": None,
    }
    done = 0
    try:
        result["malaysia"] = await search.count("type:user location:Malaysia")
        result["queries"] += 1
        for state in states:
            counts = {"total": 0, "niches": {n: (0 if langs else None) for n, langs in NICHE_LANGUAGES.items()}}
            for _, niche, query in (s for s in searches if s[0] == state):
                value = await search.count(query)
                result["queries"] += 1
                done += 1
                if niche is None:
                    counts["total"] += value
                else:
                    counts["niches"][niche] += value
                if on_progress:  # after every search: a big state (Selangor) takes minutes without a token
                    on_progress(result, done, len(searches))
            result["states"][state] = counts
            if on_progress:
                on_progress(result, done, len(searches))
        result["complete"] = True
    except SearchFailed as error:
        result["error"] = str(error)
        log.warning("GitHub supply refresh stopped after %d searches: %s", result["queries"], error)
    return result

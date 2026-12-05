"""Live job-market snapshot for the Explore map (demand only).

A refresh runs one SerpAPI Google Jobs search per niche per page (MARKET_PAGES_PER_NICHE pages x 6 niches) and is
cached for MARKET_REFRESH_DAYS. Postings that Analyze runs already fetched (job_cache) are merged in for free.
Each posting gets a niche (from the query, or keywords for analysis postings) and a state (parsed from its
location text; None when the posting only says "Malaysia" or is remote). Counts are a sample of live listings,
not total openings in the market.
"""

import asyncio
import hashlib
import logging
import re
import time
from typing import Any

import httpx

from app.config import Settings
from app.db import Database
from app.jobs.serpapi import clean_description, fetch_page

log = logging.getLogger(__name__)

NICHE_QUERIES = {
    "AI / Machine learning": "machine learning engineer",
    "Web development": "web developer",
    "Cybersecurity": "cyber security",
    "Cloud / DevOps": "devops engineer",
    "Data engineering": "data engineer",
    "Game development": "game developer",
}

NICHE_KEYWORDS = {
    "AI / Machine learning": (
        r"machine learning|\bml\b|\bai\b|data scien|deep learning|computer vision|\bnlp\b|\bllm|mlops"
    ),
    "Cybersecurity": r"secur|cyber|\bsoc\b|penetration|pentest|\bsiem\b|\bgrc\b|infosec",
    "Cloud / DevOps": r"devops|cloud|\bsre\b|site reliability|kubernetes|platform engineer|\baws\b|azure|\bgcp\b",
    "Data engineering": r"data engineer|\betl\b|analytics engineer|\bbi\b|data platform|data warehouse|big data",
    "Game development": r"\bgame|unity|unreal|gameplay",
    "Web development": r"front.?end|back.?end|full.?stack|web dev|react|angular|\bvue|node|php|laravel|wordpress",
}

# Explicit state names (and spellings) are matched first, rightmost wins ("City, State, Malaysia").
STATE_NAMES = {
    "Kuala Lumpur": ["kuala lumpur"],
    "Selangor": ["selangor"],
    "Penang": ["penang", "pulau pinang"],
    "Johor": ["johor"],
    "Perak": ["perak"],
    "Kedah": ["kedah"],
    "Kelantan": ["kelantan"],
    "Melaka": ["melaka", "malacca"],
    "Negeri Sembilan": ["negeri sembilan", "negri sembilan"],
    "Pahang": ["pahang"],
    "Perlis": ["perlis"],
    "Sabah": ["sabah"],
    "Sarawak": ["sarawak"],
    "Terengganu": ["terengganu"],
    "Putrajaya": ["putrajaya"],
    "Labuan": ["labuan"],
}
# Cities and towns, used only when no state name appears.
STATE_CITIES = {
    "Selangor": [
        "petaling jaya",
        "shah alam",
        "subang",
        "klang",
        "cyberjaya",
        "puchong",
        "kajang",
        "bangi",
        "sepang",
        "seri kembangan",
        "sunway",
        "rawang",
        "selayang",
        "gombak",
        "ampang",
    ],
    "Kuala Lumpur": ["bangsar", "mont kiara", "bukit jalil", "setapak", "wangsa maju", "kepong", "cheras"],
    "Penang": ["george town", "georgetown", "bayan lepas", "butterworth", "bukit mertajam", "seberang perai"],
    "Johor": ["iskandar puteri", "nusajaya", "batu pahat", "muar", "kulai", "pasir gudang"],
    "Perak": ["ipoh", "taiping", "teluk intan", "seri iskandar"],
    "Kedah": ["alor setar", "sungai petani", "kulim", "langkawi"],
    "Kelantan": ["kota bharu"],
    "Negeri Sembilan": ["seremban", "nilai", "port dickson"],
    "Pahang": ["kuantan", "bentong", "genting"],
    "Perlis": ["kangar"],
    "Sabah": ["kota kinabalu", "sandakan", "tawau"],
    "Sarawak": ["kuching", "miri", "sibu", "bintulu"],
}


def classify_state(location: str) -> str | None:
    text = (location or "").lower()
    best: tuple[int, str] | None = None
    for state, names in STATE_NAMES.items():
        for name in names:
            position = text.rfind(name)
            if position >= 0 and (best is None or position > best[0]):
                best = (position, state)
    if best:
        return best[1]
    for state, cities in STATE_CITIES.items():
        if any(city in text for city in cities):
            return state
    return None


def classify_niche(title: str, description: str = "") -> str | None:
    for text in (title, description[:400]):
        lowered = (text or "").lower()
        for niche, pattern in NICHE_KEYWORDS.items():
            if re.search(pattern, lowered):
                return niche
    return None


def posting_key(posting: dict) -> str:
    raw = "|".join(str(posting.get(field, "")).strip().lower() for field in ("title", "company", "location"))
    return hashlib.sha1(raw.encode()).hexdigest()[:16]


def tag(posting: dict, niche: str | None, source: str) -> dict:
    return {
        **posting,
        "description": clean_description(posting.get("description", "")),  # idempotent; upgrades old caches
        "key": posting_key(posting),
        "niche": niche,
        "state": classify_state(posting.get("location", "")),
        "source": source,
    }


async def refresh_market(client: httpx.AsyncClient, db: Database, settings: Settings, niches: list[str]) -> dict:
    """Fetch a fresh snapshot (costs pages x niches SerpAPI searches) and store it."""

    async def niche_postings(niche: str) -> tuple[list[dict], int, str | None]:
        query = NICHE_QUERIES.get(niche, niche.lower())
        postings: list[dict] = []
        token, used = None, 0
        for _ in range(settings.market_pages_per_niche):
            page = await fetch_page(query, client, settings, token)
            used += 1
            if page.warning:
                return postings, used, page.warning
            postings.extend(tag(p, niche, "map") for p in page.postings)
            token = page.next_token
            if not token:
                break
        return postings, used, None

    results = await asyncio.gather(*(niche_postings(niche) for niche in niches))
    seen: set[str] = set()
    postings: list[dict] = []
    for batch, _, _ in results:
        for posting in batch:
            if posting["key"] not in seen:
                seen.add(posting["key"])
                postings.append(posting)
    warnings = sorted({w for _, _, w in results if w})
    snapshot = {
        "refreshed_at": time.time(),
        "searches_used": sum(used for _, used, _ in results),
        "warnings": warnings,
        "postings": postings,
    }
    if postings or not db.get_market():  # never replace a good snapshot with an empty failed one
        db.set_market(snapshot)
    log.info(
        "Market refresh: %d postings, %d searches, warnings=%s", len(postings), snapshot["searches_used"], warnings
    )
    return snapshot


def market_view(db: Database, settings: Settings) -> dict[str, Any]:
    """The stored snapshot plus postings from recent Analyze runs (free), deduplicated."""
    snapshot = db.get_market() or {"refreshed_at": None, "searches_used": 0, "warnings": [], "postings": []}
    postings = [{**p, "description": clean_description(p.get("description", ""))} for p in snapshot["postings"]]
    seen = {p["key"] for p in postings}
    for cached in db.recent_job_cache(settings.market_refresh_days * 86400):
        for posting in cached:
            tagged = tag(posting, classify_niche(posting.get("title", ""), posting.get("description", "")), "analysis")
            if tagged["niche"] and tagged["key"] not in seen:
                seen.add(tagged["key"])
                postings.append(tagged)
    return {**snapshot, "postings": postings}


def is_stale(snapshot: dict | None, settings: Settings) -> bool:
    return not snapshot or time.time() - snapshot["refreshed_at"] > settings.market_refresh_days * 86400

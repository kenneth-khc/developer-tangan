from dataclasses import dataclass
from collections.abc import Awaitable, Callable
from typing import Protocol
from urllib.parse import urlparse

import httpx

from app.config import Settings
from app.parsers.website import assert_public_url

MAX_DOC_CHARS = 8000


class ScrapeError(Exception):
    """A scraper failed in a way worth telling the user about. Never fatal to an analysis."""


@dataclass
class Document:
    source: str  # platform name shown in the UI, e.g. "GitHub"
    kind: str  # see pipeline/grounding.py: CLAIM_KINDS (the user's own words) vs everything else (proof)
    url: str
    title: str
    text: str


@dataclass
class ScrapeContext:
    client: httpx.AsyncClient
    settings: Settings
    check_url: Callable[[str], Awaitable[None]] = assert_public_url  # SSRF check; tests swap it


class Scraper(Protocol):
    name: str
    hosts: tuple[str, ...]

    async def fetch(self, url: str, ctx: ScrapeContext) -> list[Document]: ...


def path_parts(url: str) -> list[str]:
    return [part for part in urlparse(url).path.split("/") if part]


def host_of(url: str) -> str:
    host = urlparse(url).hostname or ""
    return host.removeprefix("www.")


def host_matches(host: str, candidates: tuple[str, ...]) -> bool:
    return any(host == c or host.endswith(f".{c}") for c in candidates)


def clip(text: str, limit: int = MAX_DOC_CHARS) -> str:
    text = text.strip()
    return text if len(text) <= limit else text[:limit].rsplit(" ", 1)[0] + " …"


async def get_json(ctx: ScrapeContext, url: str, **kwargs) -> object:
    response = await ctx.client.get(url, **kwargs)
    if response.status_code in (403, 429):
        raise ScrapeError(f"rate limited or blocked by {host_of(url)} (HTTP {response.status_code})")
    if response.status_code == 404:
        raise ScrapeError(f"not found: {url}")
    response.raise_for_status()
    return response.json()

"""Generic page reader: CTFtime, itch.io, Credly, Devpost, personal sites, job-posting URLs and anything else
without a dedicated parser. Fetching goes through WebsiteParser's SSRF-safe fetch (public IPs only, every
redirect hop checked, 2 MB cap); trafilatura extracts the readable text.

A page gives two things: a Document for the RAG pipeline, and a SourceProfile (skills found by the taxonomy)
for the rules fallback.
"""

import re

import trafilatura

from app.models import SourceProfile
from app.parsers import ParserError
from app.parsers.website import WebsiteParser, parse_html
from app.scrapers.base import Document, ScrapeContext, ScrapeError, clip, host_of, host_matches

MIN_TEXT_CHARS = 40
TITLE_RE = re.compile(r"<title[^>]*>(.*?)</title>", re.IGNORECASE | re.DOTALL)

GENERIC_NAMES = {
    "ctftime.org": "CTFtime",
    "itch.io": "itch.io",
    "credly.com": "Credly",
    "devpost.com": "Devpost",
}
# Third-party records count as proof, not as the user's own description of their work (see grounding.cap_claims)
RECORD_KINDS = {"Credly": "credential", "CTFtime": "stats", "Devpost": "project-page", "itch.io": "project-page"}


def source_name(url: str) -> str:
    host = host_of(url)
    return next((name for domain, name in GENERIC_NAMES.items() if host_matches(host, (domain,))), "Web")


def extract(html: str) -> tuple[str, str]:
    text = trafilatura.extract(html, include_comments=False, include_tables=True, favor_recall=True) or ""
    match = TITLE_RE.search(html)
    title = re.sub(r"\s+", " ", match.group(1)).strip() if match else ""
    return title, text


async def _get(url: str, ctx: ScrapeContext) -> tuple[str, str]:
    if "://" not in url:
        url = f"https://{url}"
    try:
        return await WebsiteParser(ctx.client, ctx.check_url).fetch(url)
    except ParserError as exc:
        raise ScrapeError(str(exc)) from exc


async def fetch_page(url: str, ctx: ScrapeContext) -> tuple[str, str]:
    """(title, text) of a public web page, e.g. a job posting."""
    _, html = await _get(url, ctx)
    return extract(html)


async def read_page(url: str, ctx: ScrapeContext) -> tuple[Document, SourceProfile]:
    final_url, html = await _get(url, ctx)
    title, text = extract(html)
    if len(text) < MIN_TEXT_CHARS:
        raise ScrapeError(f"could not read any text from {url} (the page may need JavaScript)")
    name = source_name(final_url)
    doc = Document(source=name, kind=RECORD_KINDS.get(name, "page"), url=final_url,
                   title=title or host_of(final_url), text=clip(text))
    return doc, parse_html(html, final_url)

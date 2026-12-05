"""Generic page scraper: httpx + trafilatura text extraction, with an optional Playwright fallback
for JS-rendered pages (only when PLAYWRIGHT_ENABLED and the plain fetch yields almost no text).
Used for CTFtime, itch.io, Credly, Devpost, job-posting URLs and anything unrecognised."""

import logging
import re

import trafilatura

from app.scrapers.base import Document, ScrapeContext, ScrapeError, clip, host_of

log = logging.getLogger(__name__)
MIN_TEXT_CHARS = 200
TITLE_RE = re.compile(r"<title[^>]*>(.*?)</title>", re.IGNORECASE | re.DOTALL)


def extract(html: str) -> tuple[str, str]:
    text = trafilatura.extract(html, include_comments=False, include_tables=True, favor_recall=True) or ""
    match = TITLE_RE.search(html)
    title = re.sub(r"\s+", " ", match.group(1)).strip() if match else ""
    return title, text


async def render_with_browser(url: str, timeout_s: float) -> str:
    try:
        from playwright.async_api import async_playwright
    except ImportError as exc:
        raise ScrapeError(
            "page needs a browser to render; install with `uv sync --extra browser && "
            "uv run playwright install chromium`"
        ) from exc
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(headless=True)
        try:
            page = await browser.new_page()
            await page.goto(url, wait_until="networkidle", timeout=timeout_s * 1000)
            return await page.content()
        finally:
            await browser.close()


async def fetch_page(url: str, ctx: ScrapeContext) -> tuple[str, str]:
    """Return (title, text) for a public web page."""
    response = await ctx.client.get(url, follow_redirects=True)
    if response.status_code in (401, 403, 429):
        raise ScrapeError(f"{host_of(url)} refused the request (HTTP {response.status_code})")
    response.raise_for_status()
    title, text = extract(response.text)
    if len(text) < MIN_TEXT_CHARS and ctx.settings.playwright_enabled:
        log.info("Falling back to Playwright for %s", url)
        title2, text2 = extract(await render_with_browser(url, ctx.settings.http_timeout * 2))
        if len(text2) > len(text):
            title, text = title2 or title, text2
    return title, text


class GenericScraper:
    def __init__(self, name: str = "Web"):
        self.name = name
        self.hosts: tuple[str, ...] = ()

    async def fetch(self, url: str, ctx: ScrapeContext) -> list[Document]:
        title, text = await fetch_page(url, ctx)
        if len(text) < 40:
            hint = "" if ctx.settings.playwright_enabled else " (it may need PLAYWRIGHT_ENABLED=true)"
            raise ScrapeError(f"could not read any text from {url}{hint}")
        return [Document(source=self.name, kind="page", url=url, title=title or host_of(url), text=clip(text))]

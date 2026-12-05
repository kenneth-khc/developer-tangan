"""Generic website parser: portfolio, blog, personal page, project page.

The API fetches user-supplied URLs server-side, so every URL (and every redirect
hop) is checked to resolve only to public IPs. That stops requests to localhost,
cloud metadata endpoints and internal services (SSRF).
"""

import asyncio
import ipaddress
import re
import socket
from collections.abc import Awaitable, Callable
from urllib.parse import urljoin, urlparse

import httpx
from bs4 import BeautifulSoup

from app.models import SourceProfile
from app.parsers import ParserError, add_evidence, first_mention
from app.skills import extract_skills

MAX_BYTES = 2_000_000
MAX_REDIRECTS = 5

# Other profiles worth discovering on a personal site.
PROFILE_LINKS = {
    "github": re.compile(r"^https?://(?:www\.)?github\.com/([A-Za-z0-9-]{1,39})/?$"),
    "linkedin": re.compile(r"^https?://(?:[a-z]+\.)?linkedin\.com/in/[^/?#]+/?"),
    "google_scholar": re.compile(r"^https?://scholar\.google\.[a-z.]+/citations\?"),
    "orcid": re.compile(r"^https?://orcid\.org/\d{4}-\d{4}-\d{4}-\d{3}[\dX]"),
    "kaggle": re.compile(r"^https?://(?:www\.)?kaggle\.com/(?!code|datasets|competitions|learn)[^/?#]+/?$"),
    "stackoverflow": re.compile(r"^https?://(?:www\.)?stackoverflow\.com/users/\d+"),
    "codeforces": re.compile(r"^https?://(?:www\.)?codeforces\.com/profile/[\w.-]+"),
    "gitlab": re.compile(r"^https?://(?:www\.)?gitlab\.com/(?!explore|users|help)[\w.-]+/?$"),
    "huggingface": re.compile(r"^https?://huggingface\.co/[^/?#]+/?$"),
    "leetcode": re.compile(r"^https?://(?:www\.)?leetcode\.com/(?:u/)?[^/?#]+/?$"),
}
GITHUB_NON_USERS = {"about", "features", "pricing", "orgs", "topics", "sponsors", "login", "join", "explore"}


async def assert_public_url(url: str) -> None:
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ParserError(f"Only http(s) URLs are allowed: {url}", 400)
    try:
        infos = await asyncio.get_running_loop().getaddrinfo(parsed.hostname, None, type=socket.SOCK_STREAM)
    except socket.gaierror as e:
        raise ParserError(f"Could not resolve host {parsed.hostname}", 400) from e
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if not ip.is_global:
            raise ParserError(f"URL resolves to a non-public address: {url}", 400)


class WebsiteParser:
    def __init__(self, client: httpx.AsyncClient, check_url: Callable[[str], Awaitable[None]] = assert_public_url):
        self.client = client
        self.check_url = check_url

    async def fetch(self, url: str) -> tuple[str, str]:
        """Fetch with manual redirects so every hop is checked. Returns (final_url, html)."""
        for _ in range(MAX_REDIRECTS + 1):
            await self.check_url(url)
            try:
                async with self.client.stream(
                    "GET",
                    url,
                    timeout=15,
                    follow_redirects=False,
                    headers={"User-Agent": "profile-analyzer-prototype/0.1", "Accept": "text/html,*/*;q=0.5"},
                ) as r:
                    if r.is_redirect and "location" in r.headers:
                        url = urljoin(url, r.headers["location"])
                        continue
                    if r.status_code >= 400:
                        raise ParserError(f"{url} returned HTTP {r.status_code}", 502)
                    ctype = r.headers.get("content-type", "")
                    if ctype and not any(t in ctype for t in ("html", "text/plain", "xml")):
                        raise ParserError(f"{url} is not a web page ({ctype})", 422)
                    body = bytearray()
                    async for chunk in r.aiter_bytes():
                        body += chunk
                        if len(body) > MAX_BYTES:
                            break
                    return url, body.decode(r.encoding or "utf-8", errors="replace")
            except httpx.HTTPError as e:
                raise ParserError(f"Could not fetch {url}: {e}", 502) from e
        raise ParserError(f"Too many redirects for {url}", 502)

    async def parse(self, url: str) -> SourceProfile:
        if "://" not in url:
            url = f"https://{url}"
        final_url, html = await self.fetch(url)
        return parse_html(html, final_url)


def parse_html(html: str, url: str) -> SourceProfile:
    soup = BeautifulSoup(html, "html.parser")
    title = soup.title.get_text(strip=True) if soup.title else ""
    meta = soup.find("meta", attrs={"name": "description"})
    description = meta.get("content", "") if meta else ""

    links: dict[str, str] = {}
    for a in soup.find_all("a", href=True):
        href = urljoin(url, a["href"]).split("#")[0]
        for kind, pattern in PROFILE_LINKS.items():
            if kind not in links and (m := pattern.match(href)):
                if kind == "github" and m.group(1).lower() in GITHUB_NON_USERS:
                    continue
                links[kind] = href.rstrip("/")

    for tag in soup(["script", "style", "noscript", "svg", "nav", "footer", "form"]):
        tag.decompose()
    text = " ".join(soup.get_text(" ").split())

    out = SourceProfile(source="website", identifier=url, links=links)
    out.stats = {"title": title[:200], "chars": len(text)}
    page = urlparse(url).netloc
    for skill, n in extract_skills(f"{title}\n{description}\n{text}").items():
        weight = 0.4 if n < 3 else 0.55  # repeated mentions suggest a real focus
        add_evidence(out.skills, skill, "website", "mention", f"{page}: mentioned {n}×", weight, url=url,
                     location=f"Website {page}", quote=first_mention(f"{title}\n{description}\n{text}", skill))
    if len(text) < 200:
        out.warnings.append(f"{url}: very little text found (page may need JavaScript to render)")
    return out

"""Route a profile URL to its scraper. Dedicated scrapers use official/public APIs; everything else
(CTFtime, itch.io, Credly, Devpost, personal sites) goes through the generic page scraper.
Do not add scrapers for LinkedIn, Indeed or JobStreet: their terms forbid scraping."""

from app.scrapers.base import Scraper, host_matches, host_of
from app.scrapers.codeforces import CodeforcesScraper
from app.scrapers.generic import GenericScraper
from app.scrapers.github import GitHubScraper
from app.scrapers.gitlab import GitLabScraper
from app.scrapers.huggingface import HuggingFaceScraper
from app.scrapers.kaggle import KaggleScraper
from app.scrapers.leetcode import LeetCodeScraper
from app.scrapers.stackoverflow import StackOverflowScraper

DEDICATED: tuple[Scraper, ...] = (
    GitHubScraper(),
    GitLabScraper(),
    HuggingFaceScraper(),
    StackOverflowScraper(),
    CodeforcesScraper(),
    LeetCodeScraper(),
    KaggleScraper(),
)

GENERIC_NAMES = {
    "ctftime.org": "CTFtime",
    "itch.io": "itch.io",
    "credly.com": "Credly",
    "devpost.com": "Devpost",
}

BLOCKED_HOSTS = ("linkedin.com", "indeed.com", "jobstreet.com", "jobstreet.com.my")

# Platforms that used to be readable but no longer are. Links are skipped with this explanation, and the frontend
# (via /api/static) lets them through instead of calling them unsupported.
RETIRED_PLATFORMS = (
    {
        "name": "picoCTF",
        "hosts": ["picoctf.org", "picoctf.com", "cylabacademy.org"],
        "message": (
            "picoCTF moved to CyLab Security Academy, which blocks automated readers, so it can't be read. "
            "Add your picoCTF results to your resume, or link your CTFtime team instead."
        ),
    },
)


def scraper_for(url: str) -> Scraper:
    host = host_of(url)
    for scraper in DEDICATED:
        if host_matches(host, scraper.hosts):
            return scraper
    for domain, name in GENERIC_NAMES.items():
        if host_matches(host, (domain,)):
            return GenericScraper(name)
    return GenericScraper("Web")


def retired_platform(url: str) -> dict | None:
    host = host_of(url)
    return next((p for p in RETIRED_PLATFORMS if host_matches(host, tuple(p["hosts"]))), None)


def is_blocked(url: str) -> bool:
    return host_matches(host_of(url), BLOCKED_HOSTS)

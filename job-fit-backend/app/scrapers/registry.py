"""Route the frontend's profile links: one link per line, any platform.

Links to platforms with a dedicated parser (app/parsers) become that parser's handle; LeetCode goes to its
scraper; everything else (CTFtime, itch.io, Credly, Devpost, personal sites) to the generic page reader.
Do not add scrapers for LinkedIn, Indeed or JobStreet: their terms forbid scraping.
"""

import re
from dataclasses import dataclass, field

from app.parsers.website import GITHUB_NON_USERS, PROFILE_LINKS
from app.scrapers.base import clip, host_matches, host_of

MAX_PROFILES = 12
URL_RE = re.compile(r"^https?://\S+$")

# platform key (as in main.PLATFORMS) → display name
PARSED = {"github": "GitHub", "gitlab": "GitLab", "stackoverflow": "Stack Overflow", "codeforces": "Codeforces",
          "huggingface": "Hugging Face", "kaggle": "Kaggle"}
HOSTS = {"github": "github.com", "gitlab": "gitlab.com", "stackoverflow": "stackoverflow.com",
         "codeforces": "codeforces.com", "huggingface": "huggingface.co", "kaggle": "kaggle.com"}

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


@dataclass
class Routed:
    handles: dict[str, str] = field(default_factory=dict)  # platform key → profile link, for app/parsers
    leetcode: list[str] = field(default_factory=list)
    pages: list[str] = field(default_factory=list)  # generic page reader
    warnings: list[str] = field(default_factory=list)


def retired_platform(url: str) -> dict | None:
    host = host_of(url)
    return next((p for p in RETIRED_PLATFORMS if host_matches(host, tuple(p["hosts"]))), None)


def is_blocked(url: str) -> bool:
    return host_matches(host_of(url), BLOCKED_HOSTS)


def route_urls(lines: list[str]) -> Routed:
    routed = Routed()
    urls = list(dict.fromkeys(line.strip() for line in lines if line.strip()))
    if len(urls) > MAX_PROFILES:
        routed.warnings.append(f"Only the first {MAX_PROFILES} links were read.")
        urls = urls[:MAX_PROFILES]
    for url in urls:
        if not URL_RE.match(url):
            routed.warnings.append(f"Skipped “{clip(url, 60)}”: not a link.")
            continue
        if is_blocked(url):
            routed.warnings.append(f"Skipped {host_of(url)}: that site does not allow scraping.")
            continue
        if retired := retired_platform(url):
            routed.warnings.append(retired["message"])
            continue
        host = host_of(url)
        if host_matches(host, ("leetcode.com",)):
            routed.leetcode.append(url)
            continue
        key = next((k for k, h in HOSTS.items() if host_matches(host, (h,))), None)
        if key is None:
            routed.pages.append(url)
            continue
        m = PROFILE_LINKS[key].match(url)
        if not m or (key == "github" and m.group(1).lower() in GITHUB_NON_USERS):
            routed.warnings.append(f"Skipped {clip(url, 80)}: link to a {PARSED[key]} profile page, "
                                   f"e.g. https://{HOSTS[key]}/<username>.")
            continue
        if key in routed.handles:
            routed.warnings.append(f"Only one {PARSED[key]} profile is read; skipped {clip(url, 80)}.")
            continue
        routed.handles[key] = url
    return routed

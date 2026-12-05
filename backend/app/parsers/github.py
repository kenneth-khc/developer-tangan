"""GitHub parser, using the official REST API (no HTML scraping).

Without a token GitHub allows 60 requests/hour per IP; set GITHUB_TOKEN to get 5,000.
One analysis costs about 2 + DETAIL_REPOS + README_REPOS requests.
"""

import asyncio
import os
import re
import time
from datetime import datetime, timezone

import httpx

from app.models import Project, SourceProfile
from app.parsers import (ParserError, activity_weight, add_evidence, first_mention, handle_from, parse_time,
                         request_failed)
from app.skills import canonical, extract_skills

API = "https://api.github.com"
DETAIL_REPOS = 10  # repos whose full language breakdown we fetch
README_REPOS = 5  # repos whose README we read
CACHE_TTL = 600
USERNAME_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$")
PROFILE_URL = re.compile(r"github\.com/([A-Za-z0-9-]+)")


def _headers() -> dict[str, str]:
    h = {
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "profile-analyzer-prototype",
    }
    if token := os.getenv("GITHUB_TOKEN"):
        h["Authorization"] = f"Bearer {token}"
    return h


_parse_time = parse_time


def repo_weight(repo: dict, now: datetime) -> float:
    return activity_weight(repo.get("stargazers_count", 0), parse_time(repo.get("pushed_at")), now,
                           tiny=repo.get("size", 1) < 20)  # size is in KB


class GitHubParser:
    def __init__(self, client: httpx.AsyncClient):
        self.client = client
        self._cache: dict[str, tuple[float, SourceProfile]] = {}

    async def _get(self, path: str, accept: str | None = None, allow_404: bool = False):
        headers = _headers()
        if accept:
            headers["Accept"] = accept
        try:
            r = await self.client.get(f"{API}{path}", headers=headers, timeout=15)
        except httpx.HTTPError as e:
            raise request_failed("GitHub", e) from e
        if r.status_code == 404:
            if allow_404:
                return None
            raise ParserError("GitHub user not found", 404)
        if r.status_code in (403, 429) and r.headers.get("x-ratelimit-remaining") == "0":
            reset = r.headers.get("x-ratelimit-reset")
            when = f" (resets at {datetime.fromtimestamp(int(reset), timezone.utc):%H:%M} UTC)" if reset else ""
            raise ParserError(f"GitHub rate limit exceeded{when}; set GITHUB_TOKEN", 429)
        if r.status_code >= 400:
            raise ParserError(f"GitHub API error {r.status_code}", 502)
        return r.text if accept and "raw" in accept else r.json()

    async def parse(self, username: str) -> SourceProfile:
        username = handle_from(username, PROFILE_URL, USERNAME_RE, "GitHub", "https://github.com/octocat")
        key = username.lower()
        if (hit := self._cache.get(key)) and hit[0] > time.monotonic():
            return hit[1]
        profile = await self._parse(username)
        self._cache[key] = (time.monotonic() + CACHE_TTL, profile)
        return profile

    async def _parse(self, username: str) -> SourceProfile:
        user, repos = await asyncio.gather(
            self._get(f"/users/{username}"),
            self._get(f"/users/{username}/repos?per_page=100&sort=pushed&type=owner"),
        )
        now = datetime.now(timezone.utc)
        out = SourceProfile(source="github", identifier=username)

        own = [r for r in repos if not r.get("fork") and not r.get("archived")]
        forks = len(repos) - len(own)
        # Most significant repos first: weight, then stars.
        own.sort(key=lambda r: (repo_weight(r, now), r.get("stargazers_count", 0)), reverse=True)
        detailed = own[:DETAIL_REPOS]

        langs_list = await asyncio.gather(
            *(self._get(f"/repos/{r['full_name']}/languages", allow_404=True) for r in detailed)
        )
        readmes = await asyncio.gather(
            *(
                self._get(f"/repos/{r['full_name']}/readme", accept="application/vnd.github.raw+json", allow_404=True)
                for r in own[:README_REPOS]
            )
        )
        languages = {r["full_name"]: (l or {}) for r, l in zip(detailed, langs_list)}
        readme_text = {r["full_name"]: (t or "")[:20_000] for r, t in zip(own, readmes)}

        for repo in own:
            w = repo_weight(repo, now)
            stars = repo.get("stargazers_count", 0)
            label = f"repo {repo['name']}" + (f" ({stars}★)" if stars else "")
            # One evidence per skill per repo: keep the strongest reason.
            best: dict[str, tuple[float, str]] = {}

            def offer(skill: str | None, weight: float, why: str):
                if skill and weight > best.get(skill, (0, ""))[0]:
                    best[skill] = (weight, why)

            langs = languages.get(repo["full_name"])
            if langs:
                total = sum(langs.values()) or 1
                for lang, nbytes in langs.items():
                    share = nbytes / total
                    if share >= 0.1:
                        offer(canonical(lang), w * (1.0 if share >= 0.5 else 0.6), f"{lang}, {share:.0%} of code")
            elif repo.get("language"):
                offer(canonical(repo["language"]), w * 0.8, f"primary language {repo['language']}")

            for topic in repo.get("topics", []):
                offer(canonical(topic.replace("-", " ")), w * 0.7, f"topic '{topic}'")
            for skill in extract_skills(repo.get("description") or ""):
                offer(skill, w * 0.5, "mentioned in description")
            for skill in extract_skills(readme_text.get(repo["full_name"], "")):
                offer(skill, w * 0.4, "mentioned in README")

            for skill, (weight, why) in best.items():
                quote = (first_mention(repo.get("description"), skill) if why == "mentioned in description"
                         else first_mention(readme_text.get(repo["full_name"]), skill) if why == "mentioned in README"
                         else None)
                add_evidence(out.skills, skill, "github", "code", f"{label}: {why}", weight,
                             url=repo.get("html_url"), location=f"GitHub repo {repo['name']}", quote=quote)

            if readme := readme_text.get(repo["full_name"], "").strip():
                out.documents.append({"source": "GitHub", "kind": "repo", "url": repo.get("html_url") or "",
                                      "title": repo["name"], "text": readme})
            out.projects.append(
                Project(
                    name=repo["name"],
                    source="github",
                    description=repo.get("description"),
                    url=repo.get("html_url"),
                    skills=sorted(best, key=lambda s: -best[s][0]),
                    stars=stars,
                    last_updated=repo.get("pushed_at"),
                )
            )

        for skill in extract_skills(user.get("bio") or ""):
            add_evidence(out.skills, skill, "github", "mention", "GitHub bio", 0.3,
                         url=user.get("html_url") or f"https://github.com/{username}", location="GitHub bio",
                         quote=first_mention(user.get("bio"), skill))

        if user.get("blog"):
            out.links["website"] = user["blog"] if "://" in user["blog"] else f"https://{user['blog']}"
        created = _parse_time(user.get("created_at"))
        active = sum(1 for r in own if (p := _parse_time(r.get("pushed_at"))) and (now - p).days <= 365)
        out.stats = {
            "public_repos": user.get("public_repos", len(repos)),
            "original_repos": len(own),
            "forks_skipped": forks,
            "total_stars": sum(r.get("stargazers_count", 0) for r in own),
            "repos_active_last_year": active,
            "account_age_years": round((now - created).days / 365, 1) if created else 0,
            "followers": user.get("followers", 0),
        }
        if not own:
            out.warnings.append("No original (non-fork) public repos found")
        out.projects = out.projects[:15]
        return out

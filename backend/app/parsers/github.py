"""GitHub parser, using the official REST API (no HTML scraping).

Without a token GitHub allows 60 requests/hour per IP; set GITHUB_TOKEN to get 5,000.
One analysis costs about 2 + DETAIL_REPOS + README_REPOS requests.

A deep scan (`read_code`) of the repos you pick adds one API request per repo (its file tree); the files themselves
come from raw.githubusercontent.com, which doesn't count against the API's rate limit.
"""

import asyncio
import os
import re
import time
from datetime import datetime, timezone
from pathlib import PurePosixPath
from urllib.parse import quote

import httpx

from app.models import Project, SourceProfile
from app.parsers import (ParserError, activity_weight, add_evidence, first_mention, handle_from, parse_time,
                         request_failed)
from app.skills import canonical, extract_skills

API = "https://api.github.com"
DETAIL_REPOS = 10  # repos whose full language breakdown we fetch
README_REPOS = 5  # repos whose README we read
SCAN_REPOS = 6  # the most repos one deep scan reads code from
CODE_FILES = 6  # source files read per scanned repo
CONFIG_FILES = 4  # config files (manifests, Dockerfiles, CI) read per scanned repo
MIN_FILE_BYTES = 120  # smaller source files are stubs (__init__.py, re-exports)
MAX_FILE_BYTES = 60_000  # bigger ones are usually generated or vendored
RAW = "https://raw.githubusercontent.com"
CONFIG_NAMES = {
    "package.json", "pyproject.toml", "requirements.txt", "setup.py", "setup.cfg", "environment.yml", "pipfile",
    "dockerfile", "docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml", "makefile",
    "cargo.toml", "go.mod", "pom.xml", "build.gradle", "build.gradle.kts", "tsconfig.json", "vite.config.ts",
    "next.config.js", "next.config.mjs", "gemfile", "composer.json", "cmakelists.txt", ".gitlab-ci.yml",
}
CODE_EXTS = {
    ".py", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".go", ".rs", ".java", ".kt", ".scala", ".c", ".h", ".cc", ".cpp",
    ".hpp", ".cs", ".rb", ".php", ".swift", ".dart", ".sql", ".sh", ".r", ".jl", ".lua", ".vue", ".svelte", ".sol",
}
SKIP_DIRS = {
    "node_modules", "vendor", "dist", "build", "out", "target", ".venv", "venv", "env", "__pycache__", ".next",
    "coverage", "site-packages", "third_party", "external", "deps", "bower_components", ".git", "migrations",
    "public", "static", "assets", "fixtures", "examples", "docs",
}
KEY_STEMS = {"main", "app", "index", "server", "api", "routes", "router", "views", "models", "model", "cli", "core",
             "service", "services", "handler", "handlers", "train", "pipeline", "db", "schema", "auth", "lib"}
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

    async def parse(self, username: str, only: frozenset[str] | None = None) -> SourceProfile:
        """`only` (lowercase repo names) limits the profile to the repos you picked for a deep scan."""
        username = handle_from(username, PROFILE_URL, USERNAME_RE, "GitHub", "https://github.com/octocat")
        key = f"{username.lower()}|{','.join(sorted(only))}" if only else username.lower()
        if (hit := self._cache.get(key)) and hit[0] > time.monotonic():
            return hit[1]
        profile = await self._parse(username, only)
        self._cache[key] = (time.monotonic() + CACHE_TTL, profile)
        return profile

    async def list_repos(self, username: str) -> list[dict]:
        """Your public repos, most recently pushed first (forks included, flagged), for the deep-scan picker."""
        username = handle_from(username, PROFILE_URL, USERNAME_RE, "GitHub", "https://github.com/octocat")
        await self._get(f"/users/{username}")  # 404 → "GitHub user not found", rather than an empty list
        repos = await self._get(f"/users/{username}/repos?per_page=100&sort=pushed&type=owner")
        return [
            {
                "name": r["name"],
                "description": r.get("description") or "",
                "language": r.get("language") or "",
                "stars": r.get("stargazers_count", 0),
                "fork": bool(r.get("fork")),
                "pushed_at": r.get("pushed_at") or "",
                "topics": r.get("topics") or [],
                "url": r.get("html_url") or "",
            }
            for r in repos
            if not r.get("archived")
        ]

    async def read_code(self, username: str, names: list[str]) -> tuple[list[dict], list[str]]:
        """The deep scan: key source and config files from the repos you picked, as `code`/`config` documents
        (proof, not claims). Returns (documents, warnings). Forks are skipped: they aren't your work."""
        username = handle_from(username, PROFILE_URL, USERNAME_RE, "GitHub", "https://github.com/octocat")
        wanted = {name.lower() for name in names}
        repos = await self._get(f"/users/{username}/repos?per_page=100&sort=pushed&type=owner")
        picked = [r for r in repos if r["name"].lower() in wanted]
        warnings: list[str] = []
        if missing := wanted - {r["name"].lower() for r in picked}:
            warnings.append(f"Couldn't find {', '.join(sorted(missing))} among {username}'s public GitHub repos.")
        if forks := [r["name"] for r in picked if r.get("fork")]:
            warnings.append(f"Skipped {', '.join(forks)} in the deep scan: forks aren't your own work.")
        picked = [r for r in picked if not r.get("fork")]
        if len(picked) > SCAN_REPOS:
            warnings.append(f"The deep scan reads at most {SCAN_REPOS} repos, so it read the first {SCAN_REPOS} you picked.")
            picked = picked[:SCAN_REPOS]
        found = await asyncio.gather(*(self._repo_code(r) for r in picked))
        docs = [doc for repo_docs in found for doc in repo_docs]
        if picked and not docs:
            warnings.append("The deep scan found no readable source files in the repos you picked.")
        return docs, warnings

    async def _repo_code(self, repo: dict) -> list[dict]:
        full, branch = repo["full_name"], repo.get("default_branch") or "main"
        try:
            tree = await self._get(f"/repos/{full}/git/trees/{quote(branch, safe='')}?recursive=1", allow_404=True)
        except ParserError:
            return []
        paths = pick_files(tree.get("tree", []) if isinstance(tree, dict) else [])
        texts = await asyncio.gather(*(self._raw(full, branch, path) for path, _ in paths))
        html = repo.get("html_url") or f"https://github.com/{full}"
        return [
            {"source": "GitHub", "kind": kind, "url": f"{html}/blob/{quote(branch)}/{quote(path)}",
             "title": f"{repo['name']}/{path}", "text": text}
            for (path, kind), text in zip(paths, texts)
            if text and text.strip()
        ]

    async def _raw(self, full: str, branch: str, path: str) -> str | None:
        try:
            r = await self.client.get(f"{RAW}/{full}/{quote(branch)}/{quote(path)}", timeout=15)
        except httpx.HTTPError:
            return None
        if r.status_code != 200 or len(r.content) > MAX_FILE_BYTES or b"\0" in r.content[:2048]:
            return None  # missing, too big, or binary
        return r.text

    async def _parse(self, username: str, only: frozenset[str] | None = None) -> SourceProfile:
        user, repos = await asyncio.gather(
            self._get(f"/users/{username}"),
            self._get(f"/users/{username}/repos?per_page=100&sort=pushed&type=owner"),
        )
        now = datetime.now(timezone.utc)
        out = SourceProfile(source="github", identifier=username)

        own = [r for r in repos if not r.get("fork") and not r.get("archived")]
        forks = len(repos) - len(own)
        if only:
            own = [r for r in own if r["name"].lower() in only]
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


def pick_files(tree: list[dict]) -> list[tuple[str, str]]:
    """The files a deep scan reads from one repo's tree: up to CONFIG_FILES config files (manifests, Dockerfiles,
    CI workflows) and CODE_FILES source files, shallow and conventionally named ones first, tests last."""
    configs: list[tuple[tuple, str]] = []
    code: list[tuple[tuple, str]] = []
    for item in tree:
        if item.get("type") != "blob":
            continue
        path = item.get("path") or ""
        size = item.get("size") or 0
        p = PurePosixPath(path)
        parts = [part.lower() for part in p.parts[:-1]]
        if any(part in SKIP_DIRS or part.startswith(".") and part != ".github" for part in parts):
            continue
        name = p.name.lower()
        depth = len(parts)
        workflow = path.startswith(".github/workflows/") and name.endswith((".yml", ".yaml"))
        if (name in CONFIG_NAMES or workflow) and size <= MAX_FILE_BYTES:
            configs.append(((depth, name), path))
            continue
        if p.suffix.lower() not in CODE_EXTS or ".min." in name or not MIN_FILE_BYTES <= size <= MAX_FILE_BYTES:
            continue
        test = any(part in ("test", "tests", "spec", "__tests__") for part in parts) or name.startswith("test_") \
            or ".test." in name or ".spec." in name or name.endswith("_test" + p.suffix.lower())
        key = p.stem.lower() in KEY_STEMS
        code.append(((test, depth, not key, -size), path))
    configs.sort()
    code.sort()
    return [(path, "config") for _, path in configs[:CONFIG_FILES]] + [(path, "code") for _, path in code[:CODE_FILES]]

import asyncio
import re
from urllib.parse import quote

from app.scrapers.base import Document, ScrapeContext, ScrapeError, clip, get_json, path_parts
from app.scrapers.code import prepare_source, select_files

API = "https://api.github.com"
RAW = "https://raw.githubusercontent.com"  # file downloads; not counted against the REST API rate limit
RAW_CONCURRENCY = 8
# Each repo costs 1 API call (its file tree); file contents come from raw.githubusercontent.com.
# Unauthenticated GitHub allows 60 API calls/hour.
MAX_REPOS = 10
MAX_REPOS_WITH_TOKEN = 20
README_CHARS = 5000
PINNED_QUERY = (
    "query($login: String!) { user(login: $login) { pinnedItems(first: 6, types: REPOSITORY) "
    "{ nodes { ... on Repository { nameWithOwner } } } } }"
)
PINNED_BLOCK_RE = re.compile(r'pinned-item-list-item-content.*?<a [^>]*href="/([^"/?#]+/[^"/?#]+)"', re.S)


class GitHubScraper:
    name = "GitHub"
    hosts = ("github.com",)

    def _headers(self, ctx: ScrapeContext, accept: str = "application/vnd.github+json") -> dict[str, str]:
        headers = {"Accept": accept, "X-GitHub-Api-Version": "2022-11-28"}
        if ctx.settings.github_token:
            headers["Authorization"] = f"Bearer {ctx.settings.github_token}"
        return headers

    async def fetch(self, url: str, ctx: ScrapeContext) -> list[Document]:
        parts = path_parts(url)
        if not parts:
            raise ScrapeError("GitHub link has no username")
        user = parts[0]
        raw_slots = asyncio.Semaphore(RAW_CONCURRENCY)
        if len(parts) >= 2:  # a single repository link
            repo = await get_json(ctx, f"{API}/repos/{user}/{parts[1]}", headers=self._headers(ctx))
            return await self._repo_documents(repo, ctx, raw_slots)

        profile, repos, pinned = await asyncio.gather(
            get_json(ctx, f"{API}/users/{user}", headers=self._headers(ctx)),
            get_json(
                ctx,
                f"{API}/users/{user}/repos",
                params={"sort": "pushed", "per_page": 50, "type": "owner"},
                headers=self._headers(ctx),
            ),
            self._pinned_repos(user, ctx),
        )
        own = [repo for repo in repos if not repo.get("fork") and not repo.get("archived")]
        if pinned:
            # Pinned repos are the ones you chose to show employers, so they are the evidence. They can belong
            # to other owners (e.g. an org repo you contributed to); those need their own metadata call.
            by_name = {repo["full_name"].lower(): repo for repo in repos}
            chosen = await asyncio.gather(
                *(self._repo_meta(name, by_name, ctx) for name in pinned), return_exceptions=True
            )
            selected = [repo for repo in chosen if isinstance(repo, dict)]
        else:
            selected = []
        if not selected:
            selected = self._top_repos(own, ctx)
        per_repo = await asyncio.gather(*(self._repo_documents(repo, ctx, raw_slots) for repo in selected))
        repo_docs = [doc for docs in per_repo for doc in docs]

        summary = [
            f"GitHub user {profile.get('login')} ({profile.get('name') or 'no display name'}).",
            f"Bio: {profile.get('bio') or '-'}. Company: {profile.get('company') or '-'}. "
            f"Location: {profile.get('location') or '-'}.",
            f"{profile.get('public_repos', 0)} public repositories, {profile.get('followers', 0)} followers.",
        ]
        if pinned:
            summary.append("Pinned: " + ", ".join(name.split("/", 1)[1] for name in pinned))
        summary.append(
            "Repositories: "
            + "; ".join(
                f"{r['name']} ({readable(r['name'])}, {r.get('language') or 'n/a'})"
                + (f": {clip(r['description'], 80)}" if r.get("description") else "")
                for r in own[:40]
            )
        )
        profile_doc = Document(
            source=self.name,
            kind="profile",
            url=profile.get("html_url", url),
            title=f"github.com/{user}",
            text="\n".join(summary),
        )
        return [profile_doc, *repo_docs]

    def _top_repos(self, own: list[dict], ctx: ScrapeContext) -> list[dict]:
        """No pins: stars first, then repos that say what they are, then recency. Empty repos (size 0) go last."""
        own = sorted(
            own,
            key=lambda repo: (
                repo.get("size", 1) > 0,
                repo.get("stargazers_count", 0),
                bool(repo.get("description") or repo.get("topics")),
                repo.get("pushed_at") or "",
            ),
            reverse=True,
        )
        return own[: MAX_REPOS_WITH_TOKEN if ctx.settings.github_token else MAX_REPOS]

    async def _pinned_repos(self, user: str, ctx: ScrapeContext) -> list[str]:
        """The profile's pinned repos as owner/name, in pinned order; [] if none or unreadable.
        With a token: the official GraphQL API. Without: the public profile page (not the rate-limited API)."""
        try:
            if ctx.settings.github_token:
                response = await ctx.client.post(
                    f"{API}/graphql",
                    json={"query": PINNED_QUERY, "variables": {"login": user}},
                    headers=self._headers(ctx),
                )
                nodes = response.json()["data"]["user"]["pinnedItems"]["nodes"]
                return [node["nameWithOwner"] for node in nodes if node]
            response = await ctx.client.get(f"https://github.com/{user}", headers={"Accept": "text/html"})
            if response.status_code != 200:
                return []
            return parse_pinned(response.text)
        except Exception:
            return []

    async def _repo_meta(self, full_name: str, by_name: dict[str, dict], ctx: ScrapeContext) -> dict:
        if full_name.lower() in by_name:
            return by_name[full_name.lower()]
        return await get_json(ctx, f"{API}/repos/{full_name}", headers=self._headers(ctx))

    async def _repo_documents(self, repo: dict, ctx: ScrapeContext, raw_slots: asyncio.Semaphore) -> list[Document]:
        """The repo overview (metadata + README) plus one document per manifest and selected source file."""
        full_name = repo["full_name"]
        branch = repo.get("default_branch") or "HEAD"
        tree = await self._tree(ctx, full_name, branch)
        if tree is None:  # empty repo, API hiccup or rate limit: fall back to the README alone
            return [await self._readme_only_document(repo, ctx)]

        files = select_files(tree)
        manifests = files.manifests  # the overview line mentions Docker/CI either way
        if not ctx.settings.code_evidence:  # CODE_EVIDENCE=false: README only
            files.manifests, files.sources = [], []
        wanted = [files.readme] if files.readme else []
        wanted += files.manifests + files.sources
        contents = await asyncio.gather(*(self._raw(ctx, full_name, branch, path, raw_slots) for path in wanted))
        text_of = dict(zip(wanted, contents, strict=True))

        languages = sorted(files.languages.items(), key=lambda item: -item[1])
        has = [
            label
            for label, present in (
                ("Docker", any("docker" in m.lower() for m in manifests)),
                ("CI workflows", any(m.startswith((".github/workflows/", ".gitlab-ci")) for m in manifests)),
            )
            if present
        ]
        lines = [
            f"Repository {full_name} ({readable(repo['name'])}): {repo.get('description') or 'no description'}",
            f"Primary language: {repo.get('language') or 'n/a'}. "
            f"Languages: {', '.join(name for name, _ in languages) or repo.get('language') or 'n/a'}.",
            f"Files: {sum(files.languages.values())} source files, {files.tests} test files"
            + (f", {', '.join(has)}" if has else "")
            + ".",
            f"Topics: {', '.join(repo.get('topics') or []) or 'none'}. Stars: {repo.get('stargazers_count', 0)}. "
            f"Last push: {repo.get('pushed_at') or 'unknown'}.",
        ]
        readme = text_of.get(files.readme or "", "")
        if readme:
            lines.append("README:\n" + clip(readme, README_CHARS))
        docs = [
            Document(source=self.name, kind="repo", url=repo["html_url"], title=repo["name"], text="\n".join(lines))
        ]

        blob = f"{repo['html_url']}/blob/{quote(branch)}"
        for kind, paths in (("config", files.manifests), ("code", files.sources)):
            for path in paths:
                text = prepare_source(path, text_of.get(path, ""))
                if text:
                    docs.append(
                        Document(
                            source=self.name,
                            kind=kind,
                            url=f"{blob}/{quote(path)}",
                            title=f"{repo['name']}/{path}",
                            text=text,
                        )
                    )
        return docs

    async def _tree(self, ctx: ScrapeContext, full_name: str, branch: str) -> list[dict] | None:
        data = await self._safe_json(ctx, f"{API}/repos/{full_name}/git/trees/{quote(branch)}?recursive=1")
        return data.get("tree") if isinstance(data, dict) and isinstance(data.get("tree"), list) else None

    async def _raw(
        self, ctx: ScrapeContext, full_name: str, branch: str, path: str, raw_slots: asyncio.Semaphore
    ) -> str:
        async with raw_slots:
            try:
                response = await ctx.client.get(f"{RAW}/{full_name}/{quote(branch)}/{quote(path)}")
                return response.text if response.status_code == 200 else ""
            except Exception:
                return ""

    async def _readme_only_document(self, repo: dict, ctx: ScrapeContext) -> Document:
        full_name = repo["full_name"]
        languages, readme = await asyncio.gather(
            self._safe_json(ctx, f"{API}/repos/{full_name}/languages"),
            self._readme(ctx, full_name),
        )
        lines = [
            f"Repository {full_name} ({readable(repo['name'])}): {repo.get('description') or 'no description'}",
            f"Primary language: {repo.get('language') or 'n/a'}. "
            f"Languages: {', '.join((languages or {}).keys()) or 'n/a'}.",
            f"Topics: {', '.join(repo.get('topics') or []) or 'none'}. Stars: {repo.get('stargazers_count', 0)}. "
            f"Last push: {repo.get('pushed_at') or 'unknown'}.",
        ]
        if readme:
            lines.append("README:\n" + clip(readme, README_CHARS))
        return Document(source=self.name, kind="repo", url=repo["html_url"], title=repo["name"], text="\n".join(lines))

    async def _safe_json(self, ctx: ScrapeContext, url: str) -> dict | None:
        try:
            response = await ctx.client.get(url, headers=self._headers(ctx))
            return response.json() if response.status_code == 200 else None
        except Exception:
            return None

    async def _readme(self, ctx: ScrapeContext, full_name: str) -> str:
        try:
            response = await ctx.client.get(
                f"{API}/repos/{full_name}/readme", headers=self._headers(ctx, "application/vnd.github.raw+json")
            )
            return response.text if response.status_code == 200 else ""
        except Exception:
            return ""


def readable(name: str) -> str:
    """ "42_RAG_against_the_machine" -> "42 RAG against the machine", so BM25 can match words in repo names."""
    return re.sub(r"(?<=[a-z])(?=[A-Z][a-z])", " ", re.sub(r"[_\-.]+", " ", name)).strip()


def parse_pinned(html: str) -> list[str]:
    """Pinned repo names from a github.com profile page (the first repo link in each pinned card)."""
    return list(dict.fromkeys(PINNED_BLOCK_RE.findall(html)))[:6]

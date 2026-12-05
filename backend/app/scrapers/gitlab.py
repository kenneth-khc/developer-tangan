import asyncio
from urllib.parse import quote

from app.scrapers.base import Document, ScrapeContext, ScrapeError, clip, get_json, path_parts

API = "https://gitlab.com/api/v4"
MAX_PROJECTS = 6


class GitLabScraper:
    name = "GitLab"
    hosts = ("gitlab.com",)

    async def fetch(self, url: str, ctx: ScrapeContext) -> list[Document]:
        parts = path_parts(url)
        if not parts:
            raise ScrapeError("GitLab link has no username")
        username = parts[1] if parts[0] == "users" and len(parts) > 1 else parts[0]
        users = await get_json(ctx, f"{API}/users", params={"username": username})
        if not users:
            raise ScrapeError(f"GitLab user {username} not found")
        user = users[0]
        projects = await get_json(
            ctx,
            f"{API}/users/{user['id']}/projects",
            params={"order_by": "last_activity_at", "per_page": 30, "visibility": "public"},
        )
        docs = await asyncio.gather(*(self._project_document(p, ctx) for p in projects[:MAX_PROJECTS]))
        profile = Document(
            source=self.name,
            kind="profile",
            url=user.get("web_url", url),
            title=f"gitlab.com/{username}",
            text=f"GitLab user {username} ({user.get('name')}). Projects: " + ", ".join(p["name"] for p in projects),
        )
        return [profile, *docs]

    async def _project_document(self, project: dict, ctx: ScrapeContext) -> Document:
        pid = project["id"]
        branch = project.get("default_branch") or "main"

        async def optional(url: str, as_json: bool):
            try:
                response = await ctx.client.get(url, params={"ref": branch} if not as_json else None)
                if response.status_code != 200:
                    return None
                return response.json() if as_json else response.text
            except Exception:
                return None

        languages, readme = await asyncio.gather(
            optional(f"{API}/projects/{pid}/languages", True),
            optional(f"{API}/projects/{pid}/repository/files/{quote('README.md', safe='')}/raw", False),
        )
        lines = [
            f"Project {project.get('path_with_namespace')}: {project.get('description') or 'no description'}",
            f"Languages: {', '.join((languages or {}).keys()) or 'n/a'}. "
            f"Topics: {', '.join(project.get('topics') or []) or 'none'}. Stars: {project.get('star_count', 0)}.",
        ]
        if readme:
            lines.append("README:\n" + clip(readme, 5000))
        return Document(
            source=self.name, kind="repo", url=project["web_url"], title=project["name"], text="\n".join(lines)
        )

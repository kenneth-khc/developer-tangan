import asyncio

from app.scrapers.base import Document, ScrapeContext, ScrapeError, clip, get_json, path_parts

BASE = "https://huggingface.co"
MAX_READMES = 6
# (API collection, URL prefix, kind)
COLLECTIONS = (("models", "", "model"), ("datasets", "datasets/", "dataset"), ("spaces", "spaces/", "space"))


class HuggingFaceScraper:
    name = "Hugging Face"
    hosts = ("huggingface.co",)

    async def fetch(self, url: str, ctx: ScrapeContext) -> list[Document]:
        parts = path_parts(url)
        if not parts:
            raise ScrapeError("Hugging Face link has no username")
        user = parts[1] if parts[0] in ("spaces", "datasets", "models") and len(parts) > 1 else parts[0]

        listings = await asyncio.gather(
            *(
                get_json(ctx, f"{BASE}/api/{collection}", params={"author": user, "limit": 20, "sort": "likes"})
                for collection, _, _ in COLLECTIONS
            )
        )
        items = []
        for (_, prefix, kind), listing in zip(COLLECTIONS, listings, strict=True):
            for entry in listing or []:
                items.append((prefix, kind, entry))
        if not items:
            raise ScrapeError(f"no public models, datasets or spaces for {user}")
        items.sort(key=lambda item: item[2].get("likes", 0) + item[2].get("downloads", 0) / 1000, reverse=True)
        return list(await asyncio.gather(*(self._document(ctx, *item) for item in items[: MAX_READMES * 2])))

    async def _document(self, ctx: ScrapeContext, prefix: str, kind: str, entry: dict) -> Document:
        repo_id = entry["id"]
        readme = ""
        try:
            response = await ctx.client.get(f"{BASE}/{prefix}{repo_id}/raw/main/README.md")
            if response.status_code == 200:
                readme = response.text
        except Exception:
            pass
        tags = [t for t in entry.get("tags") or [] if ":" not in t][:15]
        lines = [
            f"Hugging Face {kind} {repo_id}. Task: {entry.get('pipeline_tag') or 'n/a'}. "
            f"Library: {entry.get('library_name') or entry.get('sdk') or 'n/a'}.",
            f"Tags: {', '.join(tags) or 'none'}. Likes: {entry.get('likes', 0)}. "
            f"Downloads: {entry.get('downloads', 0)}.",
        ]
        if readme:
            lines.append("README:\n" + clip(readme, 4000))
        return Document(
            source=self.name, kind=kind, url=f"{BASE}/{prefix}{repo_id}", title=repo_id, text="\n".join(lines)
        )

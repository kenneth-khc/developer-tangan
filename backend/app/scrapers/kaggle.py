"""Kaggle via the official Kaggle API (`kaggle` package). Needs KAGGLE_API_TOKEN, or the legacy
KAGGLE_USERNAME + KAGGLE_KEY pair. Lists the user's public notebooks and datasets and pulls the source of
the top notebooks. The API does not expose profile tier or medals. Without credentials, falls back to the
generic page scraper (Kaggle pages are JS-rendered, so that usually needs PLAYWRIGHT_ENABLED)."""

import asyncio
import json
import os
import tempfile
from pathlib import Path
from typing import Any

from app.config import Settings
from app.scrapers.base import Document, ScrapeContext, ScrapeError, clip, path_parts
from app.scrapers.generic import GenericScraper

BASE = "https://www.kaggle.com"
MAX_NOTEBOOK_SOURCES = 3


def _attr(obj: Any, *names: str, default: Any = None) -> Any:
    for name in names:
        value = getattr(obj, name, None)
        if value not in (None, ""):
            return value
    return default


def _notebook_text(path: Path) -> str:
    if path.suffix == ".ipynb":
        notebook = json.loads(path.read_text(encoding="utf-8"))
        cells = []
        for cell in notebook.get("cells", []):
            source = "".join(cell.get("source", []))
            if source.strip():
                cells.append(("# " if cell.get("cell_type") == "markdown" else "") + source)
        return "\n\n".join(cells)
    return path.read_text(encoding="utf-8", errors="ignore")


def _api(settings: Settings):
    if settings.kaggle_api_token:
        os.environ["KAGGLE_API_TOKEN"] = settings.kaggle_api_token
    if settings.kaggle_username and settings.kaggle_key:
        os.environ["KAGGLE_USERNAME"] = settings.kaggle_username
        os.environ["KAGGLE_KEY"] = settings.kaggle_key
    from kaggle.api.kaggle_api_extended import KaggleApi

    api = KaggleApi()
    try:
        api.authenticate()
    except SystemExit as exc:  # the kaggle client calls exit(1) on auth failure
        raise ScrapeError("Kaggle credentials were rejected; check KAGGLE_API_TOKEN / KAGGLE_KEY") from exc
    return api


def _fetch_sync(username: str, settings: Settings) -> list[Document]:
    api = _api(settings)
    kernels = api.kernels_list(user=username, page_size=20, sort_by="voteCount") or []
    datasets = api.dataset_list(user=username) or []
    docs: list[Document] = []

    for index, kernel in enumerate(k for k in kernels if k is not None):
        ref = _attr(kernel, "ref")
        title = _attr(kernel, "title", default=ref)
        lines = [
            f"Kaggle notebook {title} by {username}. Language: {_attr(kernel, 'language', default='n/a')}. "
            f"Type: {_attr(kernel, 'kernel_type', 'kernelType', default='n/a')}. "
            f"Votes: {_attr(kernel, 'total_votes', 'totalVotes', default=0)}. "
            f"Last run: {_attr(kernel, 'last_run_time', 'lastRunTime', default='unknown')}."
        ]
        if index < MAX_NOTEBOOK_SOURCES and ref:
            try:
                with tempfile.TemporaryDirectory() as tmp:
                    api.kernels_pull(ref, path=tmp, quiet=True)
                    for file in Path(tmp).iterdir():
                        if file.suffix in (".ipynb", ".py", ".r", ".R", ".Rmd"):
                            lines.append("Notebook content:\n" + clip(_notebook_text(file), 5000))
                            break
            except Exception:
                pass  # metadata alone is still evidence
        docs.append(
            Document(source="Kaggle", kind="notebook", url=f"{BASE}/code/{ref}", title=title, text="\n".join(lines))
        )

    for dataset in (d for d in datasets if d is not None):
        ref = _attr(dataset, "ref")
        docs.append(
            Document(
                source="Kaggle",
                kind="dataset",
                url=f"{BASE}/datasets/{ref}",
                title=_attr(dataset, "title", default=ref),
                text=f"Kaggle dataset {_attr(dataset, 'title', default=ref)} by {username}: "
                f"{_attr(dataset, 'subtitle', default='')}. "
                f"Downloads: {_attr(dataset, 'download_count', 'downloadCount', default=0)}. "
                f"Usability: {_attr(dataset, 'usability_rating', 'usabilityRating', default='n/a')}.",
            )
        )
    if not docs:
        raise ScrapeError(f"no public Kaggle notebooks or datasets for {username}")
    return docs


class KaggleScraper:
    name = "Kaggle"
    hosts = ("kaggle.com",)

    async def fetch(self, url: str, ctx: ScrapeContext) -> list[Document]:
        if not ctx.settings.kaggle_configured:
            return await GenericScraper(self.name).fetch(url, ctx)
        parts = path_parts(url)
        if not parts:
            raise ScrapeError("Kaggle link has no username")
        username = parts[1] if parts[0] in ("code", "datasets", "models") and len(parts) > 1 else parts[0]
        return await asyncio.to_thread(_fetch_sync, username, ctx.settings)

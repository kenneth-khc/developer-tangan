"""FastAPI entry point. Serves the API under /api and the vanilla frontend at / (same origin, no CORS).

Run from backend/:  uv run uvicorn app.main:app --reload
"""

import asyncio
import logging
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from app.api import router
from app.config import Settings, get_settings
from app.db import Database
from app.llm.client import LLM, CachedLLM, OllamaLLM
from app.pipeline import Pipeline
from app.seed.seed import seed

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")


class FrontendFiles(StaticFiles):
    """The frontend, served with `Cache-Control: no-cache`: the browser re-checks every file on each load (a cheap 304
    while it's unchanged). Without it, browsers guess a freshness time and can pair a new index.html with an old
    app.js, which leaves new buttons with no handlers."""

    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        response.headers["Cache-Control"] = "no-cache"
        return response


def create_app(settings: Settings | None = None, llm: LLM | None = None) -> FastAPI:
    settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        db = Database(settings.db_path)
        seed(db)
        db.purge_expired(settings.session_ttl_hours)
        client = httpx.AsyncClient(
            timeout=settings.http_timeout,
            headers={"User-Agent": settings.user_agent},
            follow_redirects=True,
        )
        app.state.settings = settings
        app.state.db = db
        model = llm or CachedLLM(OllamaLLM(settings), db, settings.ollama_model, settings.session_ttl_hours)
        app.state.pipeline = Pipeline(db, settings, model, client)
        app.state.client = client
        app.state.tasks = set()
        app.state.market_task = None
        if settings.ollama_warmup and llm is None:
            warmup = asyncio.create_task(model.warmup())
            app.state.tasks.add(warmup)
            warmup.add_done_callback(app.state.tasks.discard)
        try:
            yield
        finally:
            for task in [*app.state.tasks, app.state.market_task]:
                if task:
                    task.cancel()
            await client.aclose()
            db.close()

    app = FastAPI(title="DeveloperTangan API", version="0.1.0", lifespan=lifespan)
    app.include_router(router)
    if settings.frontend_dir.is_dir():
        app.mount("/", FrontendFiles(directory=settings.frontend_dir, html=True), name="frontend")
    return app


app = create_app()

"""Settings for the /api pipeline (the DeveloperTangan frontend). Read from the environment and from
backend/.env. The /v1 code reads its variables with os.getenv; load_env() puts .env values into the
environment too, so both see the same file. AI models are chosen by LLM_PROVIDERS (see app/llm/config.py).
"""

import os
from functools import lru_cache
from pathlib import Path
from typing import Literal

from dotenv import load_dotenv
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[1]
# NO_DOTENV=1 ignores .env (the tests set it, so a developer's keys never reach them)
ENV_FILE = None if os.getenv("NO_DOTENV") else BACKEND_DIR / ".env"


def load_env() -> None:
    """Values already in the environment win over .env."""
    if ENV_FILE is not None and ENV_FILE.is_file():
        load_dotenv(ENV_FILE, override=False)


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ENV_FILE, extra="ignore")

    # Jobs (SerpAPI Google Jobs). DATA_SOURCE picks live postings or the seeded demo ones; a request may override
    # it. Unset: live when SERPAPI_KEY is set, otherwise demo.
    serpapi_key: str | None = None
    serpapi_location: str = "Malaysia"
    job_cache_hours: float = 24.0
    data_source: Literal["demo", "live"] | None = None

    # Explore map: live demand (SerpAPI, MARKET_PAGES_PER_NICHE x 6 niches searches per refresh) and talent supply
    # (GitHub developer counts + OpenDOSM workforce), each refreshed in the background at most every *_REFRESH_DAYS
    market_pages_per_niche: int = 2
    market_refresh_days: float = 7.0
    supply_refresh_days: float = 7.0

    # Kaggle official API: either the newer single token or the legacy username + key pair
    kaggle_api_token: str | None = None
    kaggle_username: str | None = None
    kaggle_key: str | None = None

    github_token: str | None = None
    projects_temperature: float = 0.8  # creativity of project ideas; judgements always use 0

    # Temporary store
    db_path: Path = BACKEND_DIR / "data" / "developer_tangan.db"
    session_ttl_hours: float = 6.0
    auth_token_hours: float = 168.0  # login tokens (app/auth.py); a restart that wipes the database ends them sooner

    # Scraping
    http_timeout: float = 20.0
    user_agent: str = "DeveloperTangan/0.1 (hackathon project; profile analysis)"

    # Comma-separated origins allowed to call the API from a browser (the ui-preview site, http://localhost:5173)
    cors_origins: str = ""

    @property
    def kaggle_configured(self) -> bool:
        return bool(self.kaggle_api_token or (self.kaggle_username and self.kaggle_key))

    @property
    def default_source(self) -> Literal["demo", "live"]:
        return self.data_source or ("live" if self.serpapi_key else "demo")

    @property
    def origins(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()

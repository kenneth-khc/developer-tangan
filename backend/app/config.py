from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[1]
REPO_DIR = BACKEND_DIR.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=BACKEND_DIR / ".env", extra="ignore")

    # Local LLM
    ollama_host: str = "http://localhost:11434"
    ollama_model: str = "qwen2.5:7b-instruct"
    ollama_timeout: float = 300.0
    ollama_num_ctx: int = 8192
    # Keep the model loaded between requests; a cold load costs ~25 s on a laptop GPU.
    ollama_keep_alive: str = "30m"
    ollama_warmup: bool = True

    # Jobs (SerpAPI Google Jobs)
    serpapi_key: str | None = None
    serpapi_location: str = "Malaysia"
    job_cache_hours: float = 24.0
    # Explore map: live demand from SerpAPI (pages per niche x 6 niches searches per refresh)
    market_pages_per_niche: int = 2
    market_refresh_days: float = 7.0
    # Explore map: talent supply (GitHub developer counts + OpenDOSM workforce), refreshed in the background
    supply_refresh_days: float = 7.0

    # Kaggle official API: either the newer single token or the legacy username + key pair
    kaggle_api_token: str | None = None
    kaggle_username: str | None = None
    kaggle_key: str | None = None

    github_token: str | None = None
    projects_temperature: float = 0.8  # creativity of project ideas; judgements always use 0
    code_evidence: bool = True  # read repo source + manifests as evidence, not just READMEs

    # Temporary store
    db_path: Path = BACKEND_DIR / "data" / "developer_tangan.db"
    session_ttl_hours: float = 6.0

    # Scraping
    http_timeout: float = 20.0
    playwright_enabled: bool = False
    user_agent: str = "DeveloperTangan/0.1 (hackathon project; profile analysis)"

    frontend_dir: Path = REPO_DIR / "frontend"

    @property
    def kaggle_configured(self) -> bool:
        return bool(self.kaggle_api_token or (self.kaggle_username and self.kaggle_key))


@lru_cache
def get_settings() -> Settings:
    return Settings()

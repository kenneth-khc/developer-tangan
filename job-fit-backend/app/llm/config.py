"""Which models AI mode uses, chosen by environment variables. No code changes to switch.

  LLM_PROVIDERS=groq,cloudflare          the fallback chain, tried in order (empty: AI mode off)
  LLM_PROVIDERS_READ_JOB=groq:qwen/qwen3.8-27b,groq
  LLM_PROVIDERS_JUDGE_EVIDENCE=...       optional per-step chains (each Groq model has its own limits)
  LLM_PROVIDERS_PROJECT_IDEAS=...
  LLM_PROVIDERS_UNDERSTAND=...           the /api pipeline's steps: UNDERSTAND, ASSESS, PROJECTS, RANK_JOBS

Each entry is `name` or `name:model`. Built-in names are in PRESETS. Any other name is a custom
OpenAI-compatible provider configured with LLM_<NAME>_BASE_URL and LLM_<NAME>_MODEL. Every preset
setting can be overridden the same way:

  LLM_<NAME>_BASE_URL   e.g. https://api.example.com/v1
  LLM_<NAME>_MODEL      default model for this provider
  LLM_<NAME>_API_KEY    (presets also read their usual variable, e.g. GROQ_API_KEY)
  LLM_<NAME>_JSON_MODE  schema | object | prompt (how structured output is requested)
  LLM_<NAME>_EXTRA      JSON merged into every request, e.g. {"reasoning_effort": "medium"}

<NAME> is the name upper-cased with non-letters as "_" (my-cloud → MY_CLOUD).
"""

import json
import os
import re
from dataclasses import dataclass, field
from typing import Callable

import httpx

from app.llm.base import Provider
from app.llm.mock import MockProvider
from app.llm.openai_compat import OpenAICompatProvider

TASKS = ("read_job", "judge_evidence", "project_ideas")  # /v1 AI mode
PIPELINE_TASKS = ("understand", "assess", "projects", "rank_jobs")  # the /api pipeline (app/pipeline)


@dataclass
class Preset:
    base_url: str
    model: str
    key_env: str | None  # where the API key usually lives
    json_mode: str = "schema"
    extra: dict = field(default_factory=dict)
    free: str = ""  # free-tier note, shown in /health and the docs
    needs: tuple[str, ...] = ()  # other env vars that must be set


# Verified against each provider's docs on 2026-12-05. Free tiers change: check before relying on them.
PRESETS: dict[str, Preset] = {
    "groq": Preset("https://api.groq.com/openai/v1", "openai/gpt-oss-120b", "GROQ_API_KEY",
                   extra={"reasoning_effort": "medium", "seed": 7},
                   free="Free plan: 30 requests/min, 1,000/day, 8K tokens/min, 200K tokens/day per model"),
    "cloudflare": Preset("https://api.cloudflare.com/client/v4/accounts/{CLOUDFLARE_ACCOUNT_ID}/ai/v1",
                         "@cf/openai/gpt-oss-120b", "CLOUDFLARE_API_TOKEN", json_mode="object",
                         free="Workers Free: 10,000 neurons/day (about 14 analyses with gpt-oss-120b)",
                         needs=("CLOUDFLARE_ACCOUNT_ID",)),
    "openrouter": Preset("https://openrouter.ai/api/v1", "nvidia/nemotron-3-ultra-550b-a55b:free",
                         "OPENROUTER_API_KEY", json_mode="object",
                         free=":free models: 20 requests/min, 50/day (1,000/day after buying $10 of credit once)"),
    "gemini": Preset("https://generativelanguage.googleapis.com/v1beta/openai", "gemini-3.8-flash",
                     "GEMINI_API_KEY",
                     free="Free tier with low daily limits; Google uses free-tier prompts to improve its products"),
    "ollama": Preset("http://localhost:11434/v1", "qwen3:8b", None, json_mode="object",
                     free="Runs on your own machine: free, private, needs a capable computer"),
}

Factory = Callable[[httpx.AsyncClient, str | None], Provider]
_CUSTOM: dict[str, Factory] = {"mock": lambda client, model: MockProvider()}


def register_provider(name: str, factory: Factory) -> None:
    """Plug in a provider that isn't OpenAI-compatible. `factory(client, model_or_None)` returns a Provider."""
    _CUSTOM[name.lower()] = factory


def _var(name: str, setting: str) -> str | None:
    return os.getenv(f"LLM_{re.sub(r'[^A-Z0-9]', '_', name.upper())}_{setting}") or None


class ConfigError(ValueError):
    pass


def build_provider(spec: str, client: httpx.AsyncClient) -> Provider:
    name, _, model = spec.strip().partition(":")
    name, model = name.strip().lower(), model.strip() or None
    if name in _CUSTOM:
        return _CUSTOM[name](client, model)
    preset = PRESETS.get(name)
    base_url = _var(name, "BASE_URL") or (preset.base_url if preset else None)
    model = model or _var(name, "MODEL") or (preset.model if preset else None)
    if not base_url or not model:
        raise ConfigError(f"Unknown AI provider '{name}': set LLM_{name.upper()}_BASE_URL and LLM_{name.upper()}_MODEL")
    for env in re.findall(r"\{(\w+)\}", base_url):
        if not os.getenv(env):
            raise ConfigError(f"AI provider '{name}' needs {env}")
        base_url = base_url.replace("{" + env + "}", os.environ[env])
    api_key = _var(name, "API_KEY") or (os.getenv(preset.key_env) if preset and preset.key_env else None)
    if preset and preset.key_env and not api_key:
        raise ConfigError(f"AI provider '{name}' needs {preset.key_env}")
    extra = dict(preset.extra) if preset else {}
    if raw := _var(name, "EXTRA"):
        try:
            extra.update(json.loads(raw))
        except ValueError as e:
            raise ConfigError(f"LLM_{name.upper()}_EXTRA is not valid JSON") from e
    json_mode = _var(name, "JSON_MODE") or (preset.json_mode if preset else "object")
    if model != (preset.model if preset else None) and preset and "reasoning_effort" in extra \
            and not model.startswith("openai/gpt-oss"):
        extra.pop("reasoning_effort")  # only gpt-oss takes it on Groq
    return OpenAICompatProvider(name, base_url, model, client, api_key=api_key, json_mode=json_mode, extra=extra)


def chain_specs(task: str | None = None) -> list[str]:
    raw = (os.getenv(f"LLM_PROVIDERS_{task.upper()}") if task else None) or os.getenv("LLM_PROVIDERS", "")
    return [s.strip() for s in raw.split(",") if s.strip()]


def load_chains(client: httpx.AsyncClient) -> tuple[dict[str, list[Provider]], list[str]]:
    """Providers per task, plus configuration problems (a misconfigured provider is skipped, not fatal)."""
    chains: dict[str, list[Provider]] = {}
    problems: list[str] = []
    built: dict[str, Provider] = {}
    for task in (*TASKS, *PIPELINE_TASKS):
        chains[task] = []
        for spec in chain_specs(task):
            if spec not in built:
                try:
                    built[spec] = build_provider(spec, client)
                except ConfigError as e:
                    if str(e) not in problems:
                        problems.append(str(e))
                    continue
            chains[task].append(built[spec])
    return chains, problems

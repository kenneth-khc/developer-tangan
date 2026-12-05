"""Pluggable AI models for /v1 AI mode and the /api pipeline. See base.py (the port), config.py (choosing models),
chain.py (LangChain with_fallbacks) and client.py (the pipeline's cached client)."""

from app.llm.base import JsonRequest, JsonResult, LLMError, Provider
from app.llm.chain import Chain, ChainError
from app.llm.config import PRESETS, ConfigError, load_chains, register_provider

__all__ = ["Chain", "ChainError", "ConfigError", "JsonRequest", "JsonResult", "LLMError", "PRESETS", "Provider",
           "load_chains", "register_provider"]

# developer-tangan

See yourself the way employers do: paste your public profiles and a target job; a local LLM maps your evidence to each requirement, suggests projects for the gaps and finds jobs that fit.

Quick start (needs [uv](https://docs.astral.sh/uv/) and [Ollama](https://ollama.com)):

```bash
ollama pull qwen2.5:7b-instruct
cd backend && cp .env.example .env && uv sync
uv run uvicorn app.main:app --reload   # open http://localhost:8000
```

See [CLAUDE.md](CLAUDE.md) for architecture, configuration and conventions.

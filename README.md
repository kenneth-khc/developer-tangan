# developer-tangan

See yourself the way employers do: link your public profiles and a target job, and DeveloperTangan rates each
requirement against the evidence in your work, suggests projects for the gaps, and finds events, resources and jobs
that fit your current level.

The web app (`ui-preview/`) runs as a demo on bundled sample data, so it needs nothing but Node.js:

```bash
cd ui-preview && npm install && npm run dev    # open http://localhost:5173
```

The backend (`backend/`, FastAPI) is optional for the demo: it powers the Explore map's **Live API** mode. It uses
free cloud models (Groq, Cloudflare Workers AI, OpenRouter) with automatic fallback, and a rule-based matcher when
they're all unavailable.

```bash
cd backend && uv venv && uv pip install -r pyproject.toml --group dev
cp .env.example .env                           # optional API keys
.venv/bin/uvicorn app.main:app --reload        # http://127.0.0.1:8000 (/docs, /api/health)
```

See [CLAUDE.md](CLAUDE.md) for the repo layout and conventions, [backend/CLAUDE.md](backend/CLAUDE.md) for the
backend, and [backend/DEPLOY.md](backend/DEPLOY.md) for deploying both to Render.

# Deploying the Job Fit Analyzer (the DeveloperTangan backend)

The default setup costs **$0**. Nothing in it needs payment to work: every part that uses a free tier has a free
fallback, and the app still runs with no accounts or keys at all (rules mode).

Free tiers change often. The limits below were checked against each provider's own documentation on
**2026-12-05**; check them again before relying on them.

## What costs money, and what happens without it

| Component | Default cost | Limits on the free tier | If it's unavailable or runs out |
|---|---|---|---|
| Hosting: Render free web service | $0 | 512 MB RAM, 750 hours/month, **sleeps after 15 min idle** (first request then takes about 1 min), local files lost on restart | — (only temporary analyses, caches and **user accounts** are stored, in SQLite under /tmp; a restart clears them, so users must sign up again) |
| Live jobs: SerpAPI free plan | $0 | 250 searches/month; one per analysis, cached 24 h | `jobs: []` with a warning; or `DATA_SOURCE=demo` for the seeded sample postings |
| Rules mode (skill matching, score, report) | $0 | none: runs on the server | always available; it *is* the fallback |
| GitHub, GitLab, Stack Overflow, Codeforces, Hugging Face APIs | $0 | GitHub 60 requests/hour without a token (shared by everyone on the host's IP); Stack Overflow 300/day without a key | that source fails with a warning; the others still count |
| Kaggle API | $0 | needs a free Kaggle account token on the server | the Kaggle field is disabled |
| AI mode: Groq free plan | $0 | per model: 30 requests/min, 1,000/day, **8K tokens/min**, 200K tokens/day | next provider in `LLM_PROVIDERS` |
| AI mode: Cloudflare Workers AI | $0 | 10,000 neurons/day (about 14 analyses with gpt-oss-120b) | next provider; Cloudflare only bills if you upgrade to Workers Paid |
| AI mode: OpenRouter `:free` models | $0 (optional one-time $10 credit) | 20 requests/min, 50/day; 1,000/day after buying $10 of credit once | next provider |
| AI mode: Gemini free tier | $0 | low daily limits; **Google uses free-tier prompts to improve its products** | not in the default chain because prompts contain resume text; add it only if users accept that |
| AI mode: mock provider | $0 | none | for demos and tests: rule-based answers, clearly labelled in the report |

**When every AI provider fails** for a step (no keys, quotas used up, an outage), that step uses the rules and
the request still succeeds. On `/v1`, the response's `analysis` says which steps used AI and which provider
answered. On `/api` (the frontend), the analysis switches to the rule-based matcher and says so in `warnings`.

**Realistic capacity on free tiers:** one `/v1` AI analysis is 3 model calls and roughly 10–15K tokens. One `/api`
analysis is about 8 smaller calls (read the job, one per requirement, projects, rank jobs); a repeat of the same
profile and job is answered from the SQLite cache and spends nothing. Groq's 200K
tokens/day per model gives about 13 analyses/day per model; Cloudflare adds about 14. That suits a demo or a
class project, not a public launch.

**Optional paid upgrades** (none needed): Render Starter ($7/month, no sleeping); a one-time $10 OpenRouter
credit (50 → 1,000 free requests/day); Groq or Cloudflare paid plans for more volume. Google Cloud Run's free
allowance needs a billing account with a card. Hugging Face Docker Spaces now need a PRO plan.

## Deploy on Render (free)

The repository's root `render.yaml` deploys the DeveloperTangan demo as two free services: this backend
(`developer-tangan-api`) and the `ui-preview` frontend as a static site (`developer-tangan`).

1. Push this repository to GitHub (the `.env` file is git-ignored; never commit keys).
2. In Render: **New → Blueprint**, pick the repository. Render reads `render.yaml`: a free Python web
   service with `/api/health` as its health check, on Python 3.14 (`.python-version`), run with **one worker**
   (analyses are in-process tasks the frontend polls), and the static site.
3. Render asks for the secret values. Fill in what you have and leave the rest empty:
   - `GITHUB_TOKEN`: strongly recommended. github.com → Settings → Developer settings → Personal access
     tokens → fine-grained, **no permissions needed** (public data only).
   - `GROQ_API_KEY`: console.groq.com → API Keys.
   - `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`: Cloudflare dashboard → AI → Workers AI → Use REST API.
   - `OPENROUTER_API_KEY`: openrouter.ai → Keys (its `:free` models).
   - `SERPAPI_KEY`: serpapi.com (free plan). `DATA_SOURCE` is `demo` in the blueprint: set it to `live` (or
     empty) to show live postings.
   - The Blueprint sets `CORS_ORIGINS=https://developer-tangan.onrender.com` and builds the frontend with
     `VITE_API_BASE=https://developer-tangan-api.onrender.com`, so the two services connect on the first deploy.
     If you rename either service or add a custom domain, update both values in `render.yaml` and redeploy both.
4. Open the web site. The API's `/api/health` shows the models per pipeline step (`llm.providers`) and
   configuration problems; `/health` shows the same for `/v1` AI mode.

Because the Blueprint is already connected to `main`, commit and push `render.yaml` to `main`. With Blueprint
Auto Sync enabled, Render syncs the changed service definitions and starts their deploys; if Auto Sync is off,
open the Blueprint in Render and choose **Manual Sync**, review the planned changes, and apply them. Since the
static site's name changed from `developer-tangan-web` to `developer-tangan`, Render may create the renamed
service as a new resource while leaving the old one in place. Check `https://developer-tangan.onrender.com` and
`https://developer-tangan-api.onrender.com/api/health`; remove the old web service from Render only after the new
site is serving correctly.

**Before a demo:** free services sleep after 15 idle minutes, and the frontend gives the backend only 3 seconds
before switching to its offline sample mode. Open `https://<api>.onrender.com/api/health` a few minutes before
presenting, and run the demo profile once: the answers are then cached (until a restart), so the live run is
instant and spends no quota.

Without any AI keys, set `LLM_PROVIDERS` to empty (rules only) or to `mock` (demo answers).

## Deploy anywhere else (Docker)

```bash
docker build -t job-fit .
docker run -p 8000:8000 --env-file .env job-fit
```

The container listens on `$PORT` (default 8000), runs as a non-root user and has a health check. It works on
any container host: Google Cloud Run, Koyeb, Fly.io, a VPS.

## Choosing and switching AI models

AI mode and the `/api` pipeline talk to models through a small port (`app/llm/`), so switching is
configuration, not code. Each model is called through LangChain's `ChatOpenAI`, and a step's providers are
joined with LangChain's `with_fallbacks` (`app/llm/chain.py`): any error moves on to the next one. A provider that
just failed rests for a minute (ten after a rejected key), and a per-minute limit of up to `LLM_MAX_WAIT`
seconds is waited out.

```bash
LLM_PROVIDERS=groq,cloudflare          # tried in order; the first that answers wins
```

| Name | Default model | Key variables | Structured output |
|---|---|---|---|
| `groq` | `openai/gpt-oss-120b` | `GROQ_API_KEY` | strict JSON schema |
| `cloudflare` | `@cf/openai/gpt-oss-120b` | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | JSON object |
| `openrouter` | `nvidia/nemotron-3-ultra-550b-a55b:free` | `OPENROUTER_API_KEY` | JSON object |
| `gemini` | `gemini-3.8-flash` | `GEMINI_API_KEY` | strict JSON schema |
| `ollama` | `qwen3:8b` | none (your own machine, `http://localhost:11434`) | JSON object |
| `mock` | rule-based | none | — |

- **Another model from the same provider:** `name:model`, e.g. `groq:qwen/qwen3.8-27b`.
- **A different model per step**, so each uses its own free quota (each Groq model has separate limits):

  ```bash
  LLM_PROVIDERS=groq,cloudflare
  LLM_PROVIDERS_READ_JOB=groq:qwen/qwen3.8-27b,groq,cloudflare
  ```

  Steps: `READ_JOB`, `JUDGE_EVIDENCE`, `PROJECT_IDEAS` (`/v1` AI mode) and `UNDERSTAND`, `ASSESS`, `PROJECTS`,
  `RANK_JOBS` (the `/api` pipeline). A step without its own list uses `LLM_PROVIDERS`.
- **Any other OpenAI-compatible cloud** (most are), with no code:

  ```bash
  LLM_PROVIDERS=mycloud,groq
  LLM_MYCLOUD_BASE_URL=https://api.example.com/v1
  LLM_MYCLOUD_MODEL=some-model
  LLM_MYCLOUD_API_KEY=...
  LLM_MYCLOUD_JSON_MODE=object     # schema | object | prompt (default object)
  LLM_MYCLOUD_EXTRA={"temperature": 0}
  ```

  The same `LLM_<NAME>_*` variables override a built-in provider's settings.
- **A cloud that isn't OpenAI-compatible:** write a class with `name`, `model` and
  `async complete_json(request)` (see `app/llm/base.py`) and register it with
  `register_provider("name", factory)` from `app/llm/config.py`.

If a provider rejects strict JSON schemas, the client automatically retries with a looser mode, and an answer
that doesn't match the schema gets one repair attempt. Every answer is then checked by the app (quotes must
be in the posting, cited evidence must exist, tutorials must come from the bundled list).

Other settings: `LLM_MAX_PROMPT_CHARS` (default 14,000, about 3.5K tokens of evidence; keeps requests inside
Groq's 8K tokens/minute), `LLM_MAX_WAIT` (default 20 seconds: how long to wait on a per-minute limit
before moving to the next provider) and `LLM_CACHE_TTL` (default 86,400 = one day; `0` turns it off).

**Repeatable results:** models are asked for `temperature: 0` (Groq also gets a fixed `seed`), which makes
answers much more stable but not identical: cloud models still vary a little. So the server also remembers
each AI answer for `LLM_CACHE_TTL` seconds: sending the same job and profile again returns exactly the same
report, without using any free-tier quota. The `/v1` cache is in memory and the `/api` one in SQLite (for
`SESSION_TTL_HOURS`); on Render both are cleared by a restart or redeploy, and
any change to the job, the resume or the profiles is a new request. To override the temperature or seed for
a provider, set it in `LLM_<NAME>_EXTRA`.

## Privacy

- Rules mode sends nothing anywhere except requests to the public profile APIs.
- AI mode and the `/api` pipeline send the job posting, resume text and profile details to the configured
  provider. The resume header (name and contact details) is never sent (only full sentences from it are kept),
  and emails and phone numbers elsewhere are masked.
- Free tiers may keep or use prompts: Google says so for Gemini's free tier; on OpenRouter it depends on the
  model's provider. Check each provider's terms, and tell users which provider you use (the web page shows it).

## Not yet verified

- The AI providers have been tested against mock servers and canned answers, not live (no keys on the
  development machine). This includes the LangChain `ChatOpenAI` client and `with_fallbacks` chain. Run one real analysis per provider after adding keys, and check `analysis` in the
  response.
- The `ui-preview` static site and the two-service `render.yaml` haven't been deployed or built here (no
  `node_modules` on the development machine).
- The Docker image hasn't been built here (no Docker on the development machine). The same pinned
  requirements were installed in a clean Python 3.14 environment, and the app was started on `$PORT` and
  exercised there.

# DeveloperTangan: architecture overview (draft)

> **See yourself the way employers do.** DeveloperTangan is an evidence-based upskilling tool for Malaysian tech
> students and graduates. You paste links to your public profiles (and optionally a resume) plus a target job. It
> rates each job requirement against the evidence it finds, then suggests projects for your gaps, learning
> resources, and jobs that fit your current level.

This draft describes the code on `main` / `joon_backend`. It brings together the parts that are documented
separately in `backend/CLAUDE.md`, `backend/README.md`, `backend/DEPLOY.md` and `ui-preview/README.md`. Where they
go into more detail, this document links to them.

---

## 1. System at a glance

```
                        ┌──────────────────────────────────────────────┐
  Browser  ───────────► │ ui-preview/   React + TypeScript (Vite build) │   Render: static site
                        └───────────────┬──────────────────────────────┘   (developer-tangan-web)
                                        │ fetch() JSON over HTTPS
                                        │ Authorization: Bearer <token> (accounts)
                        ┌───────────────▼──────────────────────────────┐
                        │ backend/      Python + FastAPI                │   Render: web service
                        │   /api  for the web app (async + polling)     │   (developer-tangan-api)
                        │   /v1   for programs (synchronous FitReport)  │
                        └──┬──────────┬───────────┬──────────┬─────────┬──────────┬┘
                           │          │           │          │         │          │
               profile APIs│   BM25   │  LLM chain│  SerpAPI │ Explore │  SQLite  │ (/tmp on Render)
     GitHub, GitLab, Kaggle,│ (rag/)   │ Groq →    │  Google  │ supply: │ analyses,│
     HF, SO, Codeforces,   │ ranks    │ Cloudflare│  Jobs    │ GitHub  │ caches,  │
     LeetCode, any web page│ evidence │ → Open-   │ (or demo │ search +│ market & │
                           │          │ Router →  │ postings)│ OpenDOSM│ supply,  │
                           │          │ rules     │          │         │ accounts │
```

- **Two programs, one contract.** The frontend only renders. The backend does all the fetching, retrieval and
  model calls. They talk only through the HTTP endpoints in [section 6](#6-how-the-frontend-and-backend-talk).
- **Everything runs on free tiers.** Free Render services, free model APIs with automatic fallback, and the
  SerpAPI free plan.

---

## 2. Repository map

| Path | Status | What it is |
|---|---|---|
| `backend/` | **Current** | The FastAPI service: parsers, RAG pipeline, LLM chains, accounts, SQLite. |
| `ui-preview/` | **Current** | The web app (React + Vite + Tailwind + shadcn/ui + Magic UI). Deployed as the static site. |
| `render.yaml` | **Current** | Render Blueprint that deploys both services. |
| `frontend/` | Legacy | The first prototype UI (vanilla HTML/CSS/JS). Still in the repo; not deployed by `render.yaml`. |
| `map-demo/` | Tool | Offline Malaysia map generator (`map.py`, needs shapely) and a standalone demo. Synthetic data. |
| `idea.txt`, `slide_ok.html` | Stale | Original spec and pitch deck. They describe a local Ollama model, which is no longer used. |
| `CLAUDE.md`, `README.md` (root) | Stale | Describe the old Ollama backend. `backend/CLAUDE.md` is the accurate guide. |
| `backend/app/api.py` | Unused | An older copy of the `/api` routes; `main.py` doesn't include it (the live routes are in `web.py`). |

---

## 3. Technology choices and why

| Choice | Why |
|---|---|
| **Python 3.12+** (backend) | The backend mostly reads text and reasons about it. Python has the strongest libraries for that: LangChain and OpenAI-compatible clients, `trafilatura` (readable text from any web page), `beautifulsoup4`, `pypdf`, `python-docx`. The slow parts are network and model calls, so Python's raw speed doesn't matter. |
| **FastAPI + Pydantic** | Pydantic models define the API contract, validate the models' JSON output, and generate the interactive docs at `/docs`. `async` lets one analysis fetch every profile at the same time. |
| **uv** + `uv.lock` | Fast, reproducible installs for development. Render installs from `requirements.txt`, which pins the same versions. |
| **React + TypeScript** (frontend) | Analyze has a lot of changing state (progress stages, expandable skills, tabs, forms). React keeps the screen in sync with it. TypeScript types in `src/lib/api.ts` mirror the backend's models, so a contract change fails at compile time, not in a demo. |
| **Vite** | Fast dev server and build. Its dev proxy forwards `/api` to the backend, so there's no CORS setup locally. |
| **Tailwind + shadcn/ui + Magic UI** | Ready-made, accessible components (dialogs, tabs, alerts) and animations. Quick to build a polished UI with. |
| **BM25 retrieval** (our own, `rag/bm25.py`) | No embedding model to host, so it fits a free 512 MB server. Deterministic and explainable. Uses Lucene-style IDF, which stays positive on tiny corpora. |
| **Free cloud LLMs with fallback** | No GPU or paid keys needed. When one provider hits its limit, the next one answers. If all fail, a rule-based matcher still gives a result. |
| **SQLite** | Built in, no server, no cost. Everything it stores is temporary or can be rebuilt. |

---

## 4. Backend (`backend/`)

### 4.1 Layout

```
backend/app/
  main.py        app setup (lifespan: settings, SQLite, seed, shared httpx client, LLM, Pipeline), /v1 routes,
                 error handlers ({"detail"} on /api, {"error": {...}} on /v1)
  web.py         /api routes for the web app: health, static, analyze, analyze/{id}, market, supply
  auth.py        /api/auth/* and /api/me*: email + password accounts, bearer tokens, saved profile links
  config.py      settings from environment variables and backend/.env
  db.py          SQLite store (one connection + lock)
  seed/          static.json (platforms, niches, events, resources, demo jobs...) + seed.py
  parsers/       one parser per platform: github, gitlab, stackoverflow, codeforces, huggingface, kaggle,
                 website, resume
  scrapers/      registry.py (routes links, blocklist, retired platforms), leetcode.py, generic.py (any page)
  rag/           chunker.py, bm25.py
  pipeline/      pipeline.py (the 7 stages + grounding rules), documents.py, prompts.py, llm_schemas.py,
                 rules_fallback.py, result.py (the /api result contract)
  llm/           client.py (LLM.structured + SQLite cache), chain.py (fallbacks + cooldowns), config.py
                 (providers per step), openai_compat.py, mock.py
  jobs/          serpapi.py (Google Jobs, cached), demo.py (seeded postings), niche.py,
                 market.py (Explore's live demand snapshot)
  supply/        Explore's talent supply: GitHub developer counts per state and niche + OpenDOSM workforce
  models.py, job.py, scoring.py, narrative.py, skills.py, ai.py   the /v1 rules engine and AI mode
backend/tests/   pytest; never touches the network or a real model
```

### 4.2 Two APIs in one service

| | `/api` | `/v1` |
|---|---|---|
| For | The web app (`ui-preview`) | Other programs (the original "Job Fit Analyzer") |
| Style | Asynchronous: start, then poll for progress | Synchronous: one request, one `FitReport` |
| Job input | Text, a job URL, or just a role name | Title + description (≥ 50 chars) |
| Engine | The RAG pipeline (below), with the rules engine as fallback | Rules engine by default; `mode=ai` adds model judgements |
| Errors | `{"detail": "..."}` | `{"error": {code, message, details}}` |

Both use the same parsers and the same model chains. The `/v1` reference is in `backend/CLAUDE.md`.

### 4.3 The analysis pipeline (`/api`)

`POST /api/analyze` starts a background asyncio task that runs 7 stages. Its progress is saved in SQLite, where the
frontend's polling reads it.

| # | Stage | What happens | LLM? |
|---|---|---|---|
| 1 | **scrape** | Routes each link (`route_urls`) and fetches every profile concurrently. Links to the platforms in 4.5 go to their parsers, LeetCode to GraphQL, anything else to the generic page reader. Failures become warnings, never a failed run. | No |
| 2 | **understand** | Reads the job: title, niche (snapped to a seeded niche), seniority, 4–6 requirements. A role-only input keeps its own title. | Yes |
| 3 | **index** | Turns profile data into documents, splits them into chunks, stores them, builds a BM25 index. | No |
| 4 | **assess** | For each requirement: BM25 picks 6 chunks (at most 2 per document), then the model gives a tier (1–3), citations and next steps. | Yes, one call per requirement |
| 5 | **projects** | 3 project ideas aimed at the gaps, each in a different problem area. | Yes |
| 6 | **resources** | BM25 over the seeded learning catalog, ranked against your gap skills. | No |
| 7 | **jobs** | Live postings (SerpAPI) or seeded demo ones, ranked by BM25 against your strong skills; the model gives readiness tiers for the top 5. | Yes |

**Tiers.** Skills: 3 = Strong evidence, 2 = Partial, 1 = Evidence gap. Jobs: 3 = Ready to apply, 2 = Nearly
ready, 1 = Stretch role.

### 4.4 Grounding: the model decides, the code checks

- **Citations must be real.** Evidence can only cite chunk ids that BM25 retrieved for that requirement. Unknown
  ids are dropped. A skill with no valid citation is tier 1, "No matching evidence".
- **Claims vs proof** (`cap_claims`). A skill shown only by your own description (README, resume, profile text,
  your website) can't be Strong. Measured facts (repo languages and stars, notebooks, models, contest stats,
  Credly badges, Devpost/itch.io pages) count as proof.
- **Cleanup.** Citations that argue against themselves are dropped (`rejects_itself`). So are next steps your repo
  already shows (`drop_shown_steps`) and vague filler (`tidy_feedback`).
- **Job caps** (`cap_job_tier`, `required_years`). Postings asking for 5+ years are a stretch, 3–4 years at most
  "nearly ready". Senior titles stay a stretch unless most skills are strong.
- **Nothing invented.** The model never creates URLs, companies, postings or resources.
- **Rules fallback.** When every model fails for `understand` or `assess`, `rules_fallback.py` scores your profile
  with the `/v1` rules engine and converts the result. A warning says so.

### 4.5 Where the evidence comes from

| Source | How it's read | Credential |
|---|---|---|
| GitHub | REST API (repos, languages, README) | `GITHUB_TOKEN` recommended (60 → 5,000 requests/hour) |
| GitLab | REST API | `GITLAB_TOKEN` optional |
| Stack Overflow | Stack Exchange API | `STACKEXCHANGE_KEY` optional |
| Codeforces | Public API | none |
| Hugging Face | Public API (models, datasets, Spaces) | none |
| Kaggle | Official API (notebooks, datasets; no medals or tier) | **required**: `KAGGLE_API_TOKEN`, or `KAGGLE_USERNAME` + `KAGGLE_KEY`. Without it, Kaggle is skipped with a warning. |
| LeetCode | Unofficial GraphQL | none |
| Any other page (CTFtime, itch.io, Credly, Devpost, personal sites, job URLs) | `trafilatura`, fetched safely (public IPs only, every redirect checked, 2 MB cap) | none |
| Resume | PDF, DOCX or TXT, ≤ 5 MB. The header is reduced to full sentences, so your name and contact details are never sent to a model. | — |

- **Blocked:** LinkedIn, Indeed and JobStreet. Their terms forbid scraping.
- **Retired:** picoCTF. It moved behind a bot check; links are accepted but skipped with an explanation.

### 4.6 The model layer (`app/llm/`)

- **Chains.** `LLM_PROVIDERS` lists providers to try in order, for example `groq,cloudflare,openrouter`.
  - Built-in presets: `groq`, `cloudflare`, `openrouter`, `gemini`, and `mock` (offline demo answers).
  - Each step can have its own chain: `LLM_PROVIDERS_UNDERSTAND`, `_ASSESS`, `_PROJECTS`, `_RANK_JOBS`.
  - With `LLM_PROVIDERS` unset, no model is used and everything runs on the rules engine.
- **Transport.** Every provider is called through LangChain's `ChatOpenAI` (OpenAI-compatible APIs) and joined
  with `with_fallbacks`.
- **Fallback timing.** A failing provider rests 60 s (10 min after a rejected key). A per-minute limit is waited
  out, up to `LLM_MAX_WAIT`.
- **One entry point.** Every `/api` model call goes through `LLM.structured(schema, system, user, ...)`, which
  validates the JSON against a small Pydantic schema and retries once with the error.
- **Repeatable answers.**
  - Judgements use temperature 0. Project ideas use `PROJECTS_TEMPERATURE` (default 0.8).
  - Every validated answer is cached in SQLite, so repeating an analysis is instant and costs no quota.
- **Privacy.** Gemini isn't in the default chain, because its free tier uses prompts to improve Google's products
  and prompts contain resume text.

### 4.7 Storage (`app/db.py`)

One SQLite file: `backend/data/developer_tangan.db` locally, `/tmp/developer_tangan.db` on Render.

| Tables | Holds | Lifetime |
|---|---|---|
| `analyses`, `documents`, `chunks` | Analysis runs, their evidence and BM25 chunks | Purged after `SESSION_TTL_HOURS` (6 h) |
| `llm_cache` | Validated model answers | Purged after `SESSION_TTL_HOURS` |
| `job_cache` | SerpAPI results | Re-fetched after `JOB_CACHE_HOURS` (24 h) |
| `static_data` | Seed data from `seed/static.json` | Re-seeded when the file changes |
| `market`, `supply` | Explore's latest live-demand and supply snapshots | Refreshed in the background after `MARKET_REFRESH_DAYS` / `SUPPLY_REFRESH_DAYS` (7 days) |
| `users`, `auth_tokens`, `user_links` | Accounts, login tokens, saved profile links | Users and links until the file is deleted; tokens expire after `AUTH_TOKEN_HOURS` (168 h) |

**On Render's free plan, `/tmp` is wiped on every restart, redeploy and wake from sleep.** That clears everything
above, including accounts.

### 4.8 Accounts (`app/auth.py`)

- **Login.** Email + password. Passwords are stored as scrypt hashes, using only the standard library.
- **Tokens.** Sign-up and login return a random token. The frontend sends it as `Authorization: Bearer <token>`.
  Only its SHA-256 is stored.
- **Brute-force limit.** 5 failed logins for one email in 15 minutes returns 429. The counter is in memory, so it
  resets on restart.
- **Saved links.**
  - `PUT /api/me/links` sets the list (max 20).
  - `POST /api/analyze` with a valid token also saves the links it used.
  - A missing or bad token never blocks an analysis; it just runs anonymously.
- **Temporary by design.** Accounts vanish on a Render restart. The frontend should treat any 401 as "log in
  again". To keep accounts, move the account block of `db.py` to a hosted database.

---

## 5. Frontend (`ui-preview/`)

```
ui-preview/src/
  main.tsx, App.tsx      app shell, hash routing (#home, #analyze, #explore, #contribute, #rewards), the Analyze page
  views/                 Home.tsx (landing page), Explore.tsx, Contribute.tsx
  lib/explore-data.ts,   Explore's sample figures and its 3D/2D Malaysia map (three.js)
  lib/explore-map/
  lib/api.ts             the only file that calls the backend, plus the TypeScript types of the contract
  lib/mock.ts            offline stand-ins: bundled seed data and an in-browser sample analysis
  components/ui/         shadcn/ui and Magic UI components
  data/static.json       copy of backend/app/seed/static.json, used when the backend is unreachable
```

| Page | What it does | Data |
|---|---|---|
| **Analyze** | Profile links + resume + target job → progress stages → skills with evidence, projects, resources, jobs | **Live** from `/api` (or the offline sample analysis) |
| **Home** | Landing page | Static |
| **Explore** | Malaysia map of job demand vs developer supply per state and niche, with the evidence behind the numbers | **Live** with Live API on: demand from SerpAPI postings (`/api/market`), supply from GitHub profiles + OpenDOSM (`/api/supply`). Sample figures (with a quarterly timeline) when off or unavailable |
| **Contribute** | Contributor login, event submissions, rewards | Mocked in the browser; not yet using the backend's accounts |

**Live API switch.** The top bar has a Live API toggle: on, Analyze and Explore use the backend; off, they use
built-in sample data.

**Offline mode.** If `/api/static` doesn't answer within 3 seconds, the app uses `data/static.json` and runs
analyses in the browser (`mock.ts`), labelled as sample data. That keeps demos working when the backend is asleep.

---

## 6. How the frontend and backend talk

### 6.1 An analysis

```
ui-preview                                  backend
    │  GET /api/static  (3 s timeout) ──────────►  seed lists (platforms, niches, events…)
    │  POST /api/analyze (multipart) ───────────►  202 {id}; pipeline starts in the background
    │  GET /api/analyze/{id}   every 1.5 s ─────►  {status, stage, stages[], warnings[]}
    │        … queued → running (scrape … jobs) …
    │  GET /api/analyze/{id} ───────────────────►  {status: "done", result: AssessmentResult}
```

An analysis takes 10–60 s, too long for one HTTP request. So the work runs as a background task and the
frontend polls. That's also why the backend must run with **one worker**: the tasks live in that process's memory.

### 6.2 Endpoints

| Method & path | Body | Returns |
|---|---|---|
| `GET /api/health` | | Status, model providers per step, which keys are configured |
| `GET /api/static` | | Seed lists + `retired_platforms` |
| `POST /api/analyze` | multipart: `profiles` (newline-separated, max 12), `job`, `location`, optional `resume`, optional `source` (`demo`\|`live`) | `202 {id}` |
| `GET /api/analyze/{id}` | | `{status, stage, stage_label, stages[], warnings[], error, result}` |
| `GET /api/market` | | Explore's live postings with niche and state; starts a background refresh when stale (poll while `refreshing`) |
| `POST /api/market/refresh` | | Forces a demand refresh (at most once an hour, else 429) |
| `GET /api/supply` | | Developer counts per state and niche + OpenDOSM workforce; refreshes in the background when stale |
| `POST /api/supply/refresh` | | Forces a supply refresh (takes minutes: GitHub search is rate-limited) |
| `POST /api/auth/signup` | JSON `{email, password, name?}` | `201 {token, user}` |
| `POST /api/auth/login` | JSON `{email, password}` | `{token, user}` |
| `POST /api/auth/logout` | Bearer | `204` |
| `GET /api/me` | Bearer | `{user, links[]}` |
| `GET` / `PUT /api/me/links` | Bearer (+ JSON `{links: [...]}` for PUT) | `{links[]}` |

The interactive version is at `/docs` on the running backend.

### 6.3 The result contract

```js
{ title, niche, seniority: "entry"|"mid"|"senior",
  skills:    [{ name, tier: 1|2|3, requirement, coverage, next_steps: [string],
                evidence: [{ source, label, url, snippet, note, kind }] }],
  projects:  [{ title, tags: [skillName], duration, description, steps: [string], proof }],
  resources: [{ title, type, description, duration }],
  jobs:      [{ title, company, location, salary, tier, description, url, highlights: [{ title, items }],
                schedule, posted, via, remote }] }
```

It's defined in `backend/app/pipeline/result.py` and mirrored in `ui-preview/src/lib/api.ts`. **To change it,
update both files and `backend/CLAUDE.md` together.**

### 6.4 Errors and CORS

- **Errors.** `/api` errors are `{"detail": "..."}`. `api.ts` throws that message.
- **Development.** Vite proxies `/api` to `localhost:8000`, so both sides seem to be on the same origin and CORS
  isn't needed.
- **Hosted separately.** The site is built with `VITE_API_BASE=<API URL>`, and the API allows that site in
  `CORS_ORIGINS`. Login uses a header, not a cookie, so the two different domains need no cookie settings.

---

## 7. Running locally

**Backend** (port 8000):

```bash
cd backend
cp .env.example .env          # optional keys; everything works without them, in rules-only + demo-jobs mode
uv sync
uv run uvicorn app.main:app --reload
# http://localhost:8000/docs   interactive API
# http://localhost:8000/       a plain test form for /v1
```

**Frontend** (port 5173):

```bash
cd ui-preview
npm install
npm run dev                   # http://localhost:5173 ; /api is proxied to :8000
```

**Fully offline demo**, with no keys and no network for models:

```bash
LLM_PROVIDERS=mock DATA_SOURCE=demo uv run uvicorn app.main:app
```

---

## 8. Deployment (Render)

`render.yaml` is a Blueprint for two free services.

| Service | Type | Build / start |
|---|---|---|
| `developer-tangan-api` | Python web service, root `backend/` | `pip install -r requirements.txt`; `uvicorn app.main:app --workers 1 ...`; health check `/api/health` |
| `developer-tangan` | Static site, root `ui-preview/` | `npm ci && npm run build`, publishes `dist/` |

**Steps:**
1. Render → **New → Blueprint** → pick the repo and branch.
2. Fill in the secrets you have: `GROQ_API_KEY`, `GITHUB_TOKEN`, `KAGGLE_API_TOKEN`, `SERPAPI_KEY`, and so on.
3. The two services are already connected in `render.yaml`: `CORS_ORIGINS` is
   `https://developer-tangan.onrender.com` and `VITE_API_BASE` is `https://developer-tangan-api.onrender.com`.
   These follow the service names. If you rename a service or add a custom domain, update both values.

**Things to expect on the free plan:**
- **Sleep.** The API sleeps after 15 idle minutes, and waking takes about a minute. The frontend switches to
  offline mode after 3 s. Before a demo, open `/api/health` a few minutes early.
- **Wipes.** Every wake, restart or redeploy wipes `/tmp`: analyses, caches and accounts.
- **Auto-deploy.** Every push to the deployed branch redeploys.

Costs, free-tier limits and model details are in `backend/DEPLOY.md`.

---

## 9. Configuration reference

All settings are optional. The full list is in `backend/.env.example`.

| Area | Variables |
|---|---|
| Models | `LLM_PROVIDERS`, `LLM_PROVIDERS_<STEP>`, `GROQ_API_KEY`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `OPENROUTER_API_KEY`, `PROJECTS_TEMPERATURE` |
| Jobs | `SERPAPI_KEY`, `SERPAPI_LOCATION`, `DATA_SOURCE` (`demo`\|`live`), `JOB_CACHE_HOURS` |
| Explore | `MARKET_PAGES_PER_NICHE` (searches per refresh = pages × 6 niches), `MARKET_REFRESH_DAYS`, `SUPPLY_REFRESH_DAYS`; `GITHUB_TOKEN` speeds up the supply refresh |
| Profile sources | `GITHUB_TOKEN`, `GITLAB_TOKEN`, `STACKEXCHANGE_KEY`, `KAGGLE_API_TOKEN` (or `KAGGLE_USERNAME` + `KAGGLE_KEY`) |
| Storage & accounts | `DB_PATH`, `SESSION_TTL_HOURS`, `AUTH_TOKEN_HOURS` |
| Access | `CORS_ORIGINS` (browser origins), `API_KEYS` (protects `/v1` with `X-API-Key`) |
| Frontend (build time) | `VITE_API_BASE` |

---

## 10. Testing and conventions

- **Tests.**
  - `cd backend && uv run pytest`.
  - Tests never touch the network or a real model: HTTP is mocked with `respx` and a canned router, and models
    with `FakeLLM` or the `mock` provider.
- **Failures are warnings.** A source that can't be read becomes a warning; the analysis continues.
- **Second person.** Text shown to users says "you" and "your repo", never "the candidate".
- **Small model schemas.** Keep them flat; clamp numbers rather than fail.
- **Contract changes.** Update `result.py`, `api.ts` and `backend/CLAUDE.md` together.
- **Secrets.** Never commit `.env`, tokens or `*.db` files; they're git-ignored.

---

## 11. Known limitations and next steps

| Limitation | Next step |
|---|---|
| Accounts, analyses and caches are lost on every Render restart. | Move the account block of `db.py` (and optionally caches) to a hosted database. |
| Explore's figures are samples, not totals. Demand counts the postings fetched (12 searches per refresh). Supply counts GitHub accounts whose profile location names a Malaysian state, by main language, so cybersecurity can't be measured. | Keep saying so on the map, and add sources as quotas allow. |
| Contribute (login, submissions, rewards) is mocked in the browser. | Connect it to `/api/auth/*` and add submission endpoints. |
| The free model tiers have per-minute and daily limits. | The cache and provider fallback absorb most of it; paid tiers if usage grows. |
| The root `README.md`, root `CLAUDE.md`, `idea.txt`, slides and `backend/app/api.py` are out of date. | Replace the root README with this document and retire or update the rest. |

---

## 12. Where to read more

| Document | For |
|---|---|
| `backend/CLAUDE.md` | Backend internals: the full `/api` and `/v1` references, pipeline rules, conventions |
| `backend/README.md` | `/v1` usage and examples |
| `backend/DEPLOY.md` | Deployment, costs, free-tier limits, model presets |
| `ui-preview/README.md` | Frontend details and components |
| `/docs` on a running backend | Interactive API reference |

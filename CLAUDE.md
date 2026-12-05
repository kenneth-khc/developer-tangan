# CLAUDE.md

Guidance for Claude Code (and humans) working in this repo.

## Product

**DeveloperTangan** ("See yourself the way employers do"): an evidence-based upskilling tool for Malaysian tech students and graduates.

1. The user pastes links to public profiles (GitHub, GitLab, Kaggle, Hugging Face, LeetCode, Codeforces, Stack Overflow, CTFtime, itch.io, Credly, Devpost). They can also upload a resume and add a target job (as a URL or text).
2. A local LLM rates each job requirement against evidence found in those profiles.
3. It suggests unique projects that close the gaps, plus events, courses, and live jobs that fit the user's current level.

The full spec is in `idea.txt`, and the pitch narrative is in `frontend/slide_ok.html`.

## Repo map

```
backend/       Python FastAPI service: scraping → BM25 → local LLM (Ollama via LangChain). Also serves frontend/.
frontend/      Vanilla HTML/CSS/JS SPA. No framework, no build step, no package.json.
  index.html   All 3 views + modals. Loads only api.js.
  slide_ok.html  Pitch deck.
  api.js       API client. Fetches /api/static into global `DATA`, then injects app.js.
  app.js       All logic/rendering. Hash routing: #analyze, #explore, #contribute. Reads `DATA` at load time.
  explore-map.js + vendor/three-0.128.0/ + assets/   3D/2D Malaysia map, lazy-loaded by app.js.
map-demo/      Offline map generator (map.py, needs shapely) and a standalone demo. Synthetic data.
idea.txt       Product spec.
```

## Running

```bash
ollama pull qwen2.5:7b-instruct            # ~4.7 GB, one-off
cd backend
cp .env.example .env                       # then fill in SERPAPI_KEY / Kaggle token if you have them
uv sync
uv run uvicorn app.main:app --reload       # → http://localhost:8000 (app), /docs (API), /api/health
```

The frontend **needs the backend**: it loads all its data from `/api/static`. Open it through uvicorn, not with `file://` or a separate static server. Otherwise the page shows a "backend isn't reachable" banner.

Check and test:

```bash
cd backend
uv run pytest                  # no network or Ollama needed (respx + FakeLLM)
uv run ruff check . && uv run ruff format --check .
```

To try a different model without editing `.env`, run `OLLAMA_MODEL=qwen3:0.6b uv run uvicorn app.main:app`. Small models run the pipeline, but their judgements are poor.

## Backend

### Stack

- Python 3.11+, **FastAPI** + Pydantic, managed with **uv** (`backend/pyproject.toml`, `uv.lock`), **pytest** + **ruff**.
- **LLM:** local **Ollama** through **LangChain** (`langchain-ollama` `ChatOllama`, `with_structured_output(method="json_schema")`). There are no paid API keys. The default model is `qwen2.5:7b-instruct`.
  - Judgements use `temperature=0` and a fixed seed, so the same evidence and job give the same result.
  - `structured(..., temperature=)` overrides that per call. Only project ideas use it (`PROJECTS_TEMPERATURE`, default 0.8). The seed stays fixed, so even those are repeatable and cacheable, and the cache key includes the temperature.
  - `CachedLLM` stores every validated output in SQLite (`llm_cache`, same TTL as sessions). Re-running the same profile and job is instant.
  - The model is preloaded at startup and kept in memory (`OLLAMA_KEEP_ALIVE=30m`). A cold load costs about 25 s.
- **Store:** a **SQLite** file (`backend/data/`, gitignored). Scraped documents, chunks, and analyses are keyed by analysis id and purged after `SESSION_TTL_HOURS`.
- **Retrieval:** **BM25 only**, our own implementation in `rag/bm25.py`.
  - It uses Lucene-style IDF, which stays positive. `rank_bm25`'s Okapi IDF goes negative on tiny corpora and returned nothing.
  - No embeddings.
- **Scraping:** `httpx` + `trafilatura`. Optional **Playwright** fallback (`uv sync --extra browser`, `PLAYWRIGHT_ENABLED=true`) is used only when a page yields almost no text.
- **Jobs:** **SerpAPI** Google Jobs (`engine=google_jobs`, `location=Malaysia`, `gl=my`). The free plan allows 250 searches a month.
  - **Analyze** costs 1 search per job query, cached for 24 h.
  - **Explore map** costs 12 searches per refresh (2 pages × 6 niches), cached for 7 days (`jobs/market.py`).
  - Google Jobs flattens bullet lists into run-on text. `clean_description()` recovers headings, bullets and `Label: value` lines. It is idempotent and is also applied when serving, so old cached postings get cleaned too.
- **Talent supply (Explore map):** `supply/` builds one snapshot, refreshed in the background at most every `SUPPLY_REFRESH_DAYS` (7):
  - **GitHub user search** (`supply/github.py`): profiles whose location names a state or one of its big cities, and per niche via `language:` (a user's main repo language).
    - Search has no OR across locations, so each later term excludes the earlier ones (`-location:Selangor`) and every profile counts once. Several `language:` qualifiers in one query are ORed.
    - Niche languages are disjoint (`NICHE_LANGUAGES`). Python is left out because web, data and AI developers all use it. Cybersecurity has no language signal, so it is `null` ("not measurable"), never 0.
    - About 216 searches per refresh. Search allows 30/min with `GITHUB_TOKEN` and 10/min without; requests are paced on `X-RateLimit-*` and `Retry-After`. A first run saves progress state by state. A run that stops early keeps the last complete counts and retries after an hour.
    - It is a proxy for developers who show their work publicly, not a census. The UI says so.
  - **OpenDOSM** (`supply/opendosm.py`, data.gov.my open API, no key): `lfs_qtr_state` (employed per state, last 12 quarters), `lfs_qtr` (national), `lfs_district` (per district, latest year), `formal_wages_msic` (national formal-sector info & comm employees, the only ICT series). None of it is per niche or ICT per state, so it is context and a denominator, not niche supply.
- **Kaggle:** the official **Kaggle API** (`kaggle` 2.x). It lists public notebooks (and pulls the source of the top 3) and datasets, but has no tier or medals.
  - Without credentials, Kaggle falls back to the generic scraper.
  - Gotcha: the client calls `exit(1)` on auth failure, so `scrapers/kaggle.py` catches `SystemExit`.

### Env vars (`backend/.env`, documented in `.env.example`)

- **LLM:** `OLLAMA_HOST`, `OLLAMA_MODEL`, `OLLAMA_KEEP_ALIVE`.
- **Projects:** `PROJECTS_TEMPERATURE` (default 0.8).
- **Jobs:** `SERPAPI_KEY`, `SERPAPI_LOCATION`, `JOB_CACHE_HOURS`, `MARKET_PAGES_PER_NICHE`, `MARKET_REFRESH_DAYS`.
- **Supply:** `SUPPLY_REFRESH_DAYS` (GitHub search also uses `GITHUB_TOKEN`).
- **Kaggle:** `KAGGLE_API_TOKEN`, or the legacy pair `KAGGLE_USERNAME` + `KAGGLE_KEY`.
- **Evidence:** `CODE_EVIDENCE` (default `true`). Repo source files and manifests are read as evidence, not just READMEs. Set it to `false` for README-only.
- **GitHub:** `GITHUB_TOKEN` (recommended). Raises the limit from 60 to 5000 requests/hour. A profile costs about 18 requests, so without a token about 3 analyses an hour exhaust it. It also raises search (Explore supply) from 10 to 30 queries/min.
- **Storage:** `DB_PATH`, `SESSION_TTL_HOURS`.
- **Scraping:** `PLAYWRIGHT_ENABLED`.

### Layout

```
backend/app/
  main.py        create_app(settings, llm) — lifespan wires DB, seed, httpx client, Pipeline; mounts frontend/ at /
  config.py      pydantic-settings (reads backend/.env)
  api.py         routes (below)
  pipeline.py    the 7-stage analysis + grounding rules
  schemas.py     API/result models (the result contract)
  db.py          SQLite: static_data, analyses, documents, chunks, job_cache, market and supply (latest snapshots), llm_cache
  seed/          static.json (formerly frontend/data.js MOCK) + seed.py (re-seeds whenever static.json changes)
  scrapers/      base.py (Scraper protocol, Document, ScrapeError), registry.py (route by host, blocklist, retired)
                 code.py (which repo files to read: README, manifests, a source budget; skips vendored/generated)
                 github, gitlab, huggingface, stackoverflow, codeforces (public JSON APIs), leetcode (unofficial GraphQL),
                 kaggle (official API), generic (any page; CTFtime/itch.io/Credly/Devpost/job URLs), resume (pypdf)
  rag/           chunker.py (prose: 220-word windows, 40 overlap; code/config: 20-line windows, 4 overlap; ids c1..cN), bm25.py
  llm/           client.py (the ONLY place that calls the LLM), schemas.py (LLM output models), prompts.py
  jobs/serpapi.py  fetch_page (1 search), search_jobs (Analyze, cached), normalize + clean_description
  jobs/market.py   Explore-map snapshot: refresh_market, market_view, classify_state, classify_niche
  supply/          Explore-map talent supply: __init__ (refresh_supply, is_stale), github.py (developer counts), opendosm.py (workforce)
backend/tests/   conftest.py has FakeLLM + mock_github(); tests use respx, never the network
```

### API

- `GET  /api/health`: Ollama reachability, whether the model is pulled, and which keys are configured.
- `GET  /api/static`: seeded lists (platforms, states, niches, types, sample, communities, events, contributions, institutions, rewards).
- `POST /api/analyze` (multipart): `profiles` (newline-separated URLs, max 12), `job` (text or a URL), `location` (a state, `all` or `Online`), and optional `resume` (PDF or .txt, up to 5 MB). Returns `202 {id}`. The run happens in an in-process asyncio task.
- `GET  /api/analyze/{id}`: `{status: queued|running|done|error, stage, stage_label, stages[{key,label,state}], warnings[], error, result}`. The frontend polls this every 1.5 s.
- `GET  /api/market`: `{status: ready|refreshing|empty|disabled, message, refreshed_at, searches_used, warnings, postings[]}`.
  - Each posting is a `Posting` plus `key`, `niche`, `state` (null if it only says "Malaysia" or is remote) and `source` (`map` or `analysis`).
  - When the snapshot is stale, the call starts a background refresh; the frontend polls every 4 s while `refreshing`.
- `POST /api/market/refresh`: forces a refresh, at most once an hour (otherwise 429).
- `GET  /api/supply`: `{status: ready|refreshing|empty, message, refreshed_at, refresh_days, progress: {done,total}|null, warnings, niche_languages, github, workforce}`.
  - `github`: `{states: {State: {total, niches: {Niche: count|null}}}, malaysia, niche_languages, terms, queries, complete, token, error}`.
  - `workforce`: `{quarters[12], states: {State: [employed…]}, national[…], district_year, districts: [{state, district, employed}], ict: {month, info_comm_employees, formal_employees}, sources}`. Figures are persons.
  - A stale, missing or incomplete snapshot starts a background refresh; poll while `refreshing`.
- `POST /api/supply/refresh`: forces a refresh, at most once an hour (otherwise 429).

### Pipeline (`pipeline.py`)

Independent work overlaps:
- the job is read and understood while profiles download;
- SerpAPI is queried while skills are assessed;
- projects and job ranking are started together.

Ollama serves one request at a time by default. Setting `OLLAMA_NUM_PARALLEL=2` (or more) on the **Ollama server** lets the concurrent LLM calls actually overlap. That's about 1.4 GB extra VRAM for 3 slots at an 8k context. Measured warm on an RTX 3070 laptop: about 19–22 s per analysis; a repeat from the cache takes about 1 s.

1. **scrape.** Fetch all links concurrently, and read the job URL if one was given.
   - Blocked hosts and failed scrapes become **warnings**; the run continues.
   - A job URL that can't be read is a user-facing error ("paste the text instead").
   - GitHub profiles use the **pinned repos** (up to 6): the ones the user chose to show employers. Pins come from the GraphQL API with `GITHUB_TOKEN`, otherwise from the public profile page (1 non-API request). Pinned repos owned by others (org contributions) are included.
   - With no pins, up to 10 repos are read (20 with a token), picked by stars, then having a description, then recency.
   - Repo names are also written as words ("42 RAG against the machine") so BM25 can match them.
   - Each repo costs 1 API call: its git tree. That gives languages, a test-file count, Docker/CI presence, and the README path. File contents come from `raw.githubusercontent.com`, which doesn't count against the API rate limit.
   - Manifests and up to 80k characters of source per repo become `code`/`config` documents (`scrapers/code.py`). `CODE_EVIDENCE=false` turns this off. It skips tests, generated and lock files, dependency folders, submodules, and nested packages in SDK/vendor-named folders (e.g. a course-provided `llm_sdk/`).
   - **How it was validated:** an A/B run on a real profile with 3 roles and 12–13 requirements, README-only vs code-aware.
     - With batches of 3 requirements per LLM call, qwen2.5:7b's tiers were unstable and requirements got mixed up, so it stayed off.
     - With one requirement per call, code-aware was at least as good on every requirement, better on 2–4, and cited real files (`semantic.py`, `api.py`, `auth.py`). Its only lower rating was a correct one: an IoT dashboard is not cloud-infrastructure evidence.
     - The trial scripts are not in the repo.
   - GitHub repos linked from the resume (up to 5) are fetched too, so a project listed on the resume is read even when it isn't in the top repos. Documents are deduplicated by URL.
2. **understand.** LLM → `JobUnderstanding`: title, niche, seniority (`entry|mid|senior`), and 4–6 requirements, each with `keywords`.
   - If the job input is just a role (8 words or fewer, one line, no punctuation, e.g. "Applied AI Intern"), it is used as the title verbatim (`grounded_title`). Otherwise the 7B model may swap in a more common title, and the SerpAPI query, which uses the title, would search the wrong role.
   - The niche is snapped to a seeded niche (`snap_niche`): an exact match first, then the Explore map's keyword classifier (`classify_niche`), then fuzzy matching with a 0.5 cutoff. A cutoff of 0 once turned "AI" into "Data engineering".
   - Duplicate requirements are removed.
3. **index.** Chunk the documents, persist them to SQLite, and build BM25.
4. **assess.** BM25 retrieves 6 chunks per requirement (see `diverse_top` below), using its name, text and keywords. Then the LLM returns a tier, citations and `next_steps`, one requirement per call (`ASSESS_BATCH = 1`).
   - Batches of 3 made qwen2.5:7b mix requirements up: one skill's coverage and steps would talk about another. Single calls cost about 1.5 s more per analysis.
   - Judgements are matched by requirement **number**, not name: 7B models alter names.
   - 7B models sometimes leave a requirement out of a batch. Each skipped one is re-asked on its own; it never silently becomes "No matching evidence". An empty `skills` list fails validation (`LLMInvalidOutput`), which triggers the client's retry.
   - Evidence is capped at 3 per skill, one per source document.
   - Self-rejecting citations are dropped (`rejects_itself`). Retrieval always returns its top chunks, so the model sometimes cites one only to say it isn't evidence ("your Pac-Man ghost AI … does not involve agentic AI"). A note is dropped when it says "unrelated", or negates a phrase naming at least half the requirement's specific words. Qualified negations ("not *explicit* containerization") and generic names (API, data) are kept as partial evidence. If nothing is left, the skill is tier 1.
   - This is a judgement problem, not a retrieval one, so hybrid retrieval (embeddings + RRF) would not fix it.
   - Retrieval (`diverse_top`) gives each requirement 6 chunks:
     - at most 2 from one document;
     - up to 3 code/config chunks and the rest prose (README, resume, ...), because prose repeats keywords densely and would otherwise outrank the code that proves them. Unused slots go to the other side.
   - **Claims cap at Partial** (`cap_claims`, only when `CODE_EVIDENCE` is on):
     - A tier-3 skill whose evidence is only README, resume or profile text (`CLAIM_KINDS`) becomes tier 2. Its coverage says it's "only described in your …, not shown in code", and "Show the code: …" becomes its first next step.
     - Code, config and third-party records (Credly, contest stats, Stack Overflow answers, Hugging Face models, Kaggle notebooks, other pages) count as proof.
   - `drop_shown_steps` drops "add/implement X" next steps when the repo they point at already has X. The model only sees the chunks retrieved for one requirement, so it once asked for recall@k in `api.py` while `evaluate.py` computes it.
     - Scope (`RepoTokens`, built from every indexed chunk, file paths included): the repo the step names, by repo name or a file name with an extension (`api.py`, not `Dockerfile`), else the cited repos.
     - Only the verb's object is checked ("Add a Dockerfile to containerize the FastAPI app" survives when FastAPI is shown). It needs at least one technical term (a capital, digit or symbol: `ChromaDB`, `JWT`, `recall@k`) found in at most half the repos, and every specific word of the object present (light stemming). Plain words ("feature creation"), vague ones ("error handling") and broad ones (AI, ML) never drop a step on their own.
     - Checked against all 31 stored steps for a real profile: it drops exactly the 2 redundant ones.
   - `tidy_feedback` enforces what the model ignores in the prompt: tier-3 coverage loses any "but …" gap, keeps at most 1 next step, and vague filler ("lacks detailed implementation") is removed from coverage and steps.
   - Prompt rules: code is stronger than a claim, but a specific claim in a README or resume is still tier 2, not a gap. Subjective requirements ("clean code") are skipped when reading the job. Prompt examples are templates with `<placeholders>`: a 7B model copies concrete example sentences verbatim.
5. **projects.** The LLM proposes 3 projects aimed at the gaps, at `PROJECTS_TEMPERATURE`.
   - The prompt gets each tier-1/2 skill with its requirement (not the per-skill next steps, which made it propose chores like "add a README section"), and asks for substantial, useful builds plus a `proof` line: what an employer can check when it's done.
   - Each project is set in a different problem area (`problem_areas()`: 3 of 14, picked from a hash of the role and skills, so repeatable and cacheable). Without that, the 7B model stays generic even at 0.8.
   - No country, city or language theme unless the role asks for it (an earlier "Malaysian context is welcome" line made every idea Malaysian), and overused ideas (todo, weather, sentiment analysis, stock prediction, ...) are banned.
   The backend then:
   - drops any that duplicate an existing repo or notebook title;
   - snaps tags to real skill names.
6. **resources.** Deterministic, with **no LLM**: BM25 ranks the seeded per-niche catalog (taken from the old mock assessments) against the gap skills. Events are filtered client-side by `result.niche`.
7. **jobs.** SerpAPI query = `"{title} {state}"`. BM25 ranks the postings against the user's strong skills, then the LLM gives readiness tiers for the top 5.
   - `cap_job_tier` overrides the LLM:
     - with no tier-2+ skill, every job is a stretch;
     - postings asking for 5+ years of experience are a stretch, and 3–4 years are at most "nearly ready" (`required_years()` reads the full description; users are students and graduates, and public evidence can't prove years of employment);
     - senior, lead or head titles stay a stretch unless most skills are strong.
   - The LLM sees each posting's first 1200 characters, plus the required years spelled out.

### Result contract

The frontend renderers (`renderAssessment` in `app.js`) consume exactly this shape (`schemas.AssessmentResult`):

```js
{ title, niche, seniority: "entry"|"mid"|"senior",
  skills:    [{ name, tier: 1|2|3, requirement, coverage, next_steps: [string], evidence: [{ source, label, url, snippet, note, kind }] }],
  projects:  [{ title, tags: [skillName], duration, description, steps: [string], proof }],
  resources: [{ title, type, description, duration }],
  jobs:      [{ title, company, location, salary, tier, description, url, highlights: [{ title, items }], schedule, posted, via, remote }] }
```

- **Skill tiers:** 3 = Strong evidence, 2 = Partial, 1 = Evidence gap.
- **`next_steps`:** up to 3 items of the form `"<specific missing piece>: <what to build or show, and where>"`.
  - They are shown as "What to address" when a skill is expanded ("To go further" for tier 3).
  - They are kept even for a tier-1 skill with no valid citation, because they say what to build.
  - Project ideas are generated from the gaps' next steps.
- **Job tiers:** 3 = Ready to apply, 2 = Nearly ready, 1 = Stretch role.
- Resume evidence has `url: ""`, which the UI renders as plain text.
- Evidence `kind` is the source document's kind: `code | config | repo` (README and metadata) `| resume | profile | notebook | ...`.
  - The UI tags each row (e.g. "GitHub · Code") and renders `code`/`config` snippets as preformatted code.
  - Code evidence URLs link to the exact lines (`…/blob/<branch>/<path>#L17-L36`).
- Job `description` is cleaned text: blank lines separate blocks, and bullets start with `"• "`. `jobDetailHTML()`/`formatJobText()` in `app.js` render it for both Analyze and Explore. Google Jobs currently returns no `highlights`, but they are rendered when present.

## Conventions

- **Frontend:**
  - Keep it vanilla JS with no build step and no framework. Use `"use strict"`.
  - App data lives in the global `DATA`, set by `api.js` before `app.js` runs.
  - If you change the result contract, update `schemas.py`, `renderAssessment`, and this file together.
  - **Explore:**
    - The map shows **live demand only**: posting counts per region and niche from `/api/market`. Supply/gap modes and the timeline were removed on purpose; there is no real supply source.
    - `exploreRows` is rebuilt in place by `buildExploreRows()`. The map holds a reference to it.
    - Postings are matched to a district when the location text contains the district name; otherwise they count at state level only.
    - The "Browse as a list" card (regions or postings, with search) must stay usable without the map. When WebGL fails, the map tells users to use it.
- **Text shown to the user is written to them in the second person ("you", "your repo"), never "the candidate".** The prompts in `llm/prompts.py` enforce this.
- **The LLM is the decision engine, but the backend enforces grounding (`pipeline.py`):**
  - Every LLM call goes through `LLM.structured(schema, system, user)` in `llm/client.py`. It validates against the schema and retries once with the error.
  - Keep LLM schemas small and flat (they target 7B models). Clamp numbers rather than fail.
  - Evidence is built only from chunk ids that BM25 actually retrieved **for that requirement**. Unknown ids are dropped, and there is one evidence row per source document.
  - A skill with no valid citation is tier 1, "No matching evidence".
  - Strong (tier 3) needs proof, not just the user's own description of the work (`cap_claims`).
  - Never let the LLM invent URLs, companies, postings or resources.
- **Scrapers:**
  - Implement the `Scraper` protocol and register in `registry.py`.
  - Raise `ScrapeError` with a human-readable reason. Failures must never fail the whole analysis.
  - Respect rate limits; prefer official or public APIs over HTML scraping.
  - **Do not scrape LinkedIn, Indeed or JobStreet**: they are on the blocklist because their terms forbid it.
  - **Retired platforms** (`RETIRED_PLATFORMS` in `registry.py`, also served in `/api/static`) are ones we can no longer read. Their links are accepted but skipped with an explanation.
    - picoCTF moved to CyLab Security Academy (`learn.cylabacademy.org`). It sits behind a Cloudflare bot check, and its robots.txt disallows AI crawlers. `play.picoctf.org` no longer exists. Don't work around the bot check.
- **SerpAPI:** the free quota is small, so always go through `search_jobs` (cached). With no key or no quota, return `jobs: []` plus a warning, never fake postings.
- **Secrets:** never commit `.env`, `kaggle.json`, `access_token`, or `*.db`. These are already in `.gitignore`.
- **Python:**
  - Type hints, async I/O over the shared `httpx.AsyncClient`, ruff-clean code (line length 120).
  - Tests must not hit the network or Ollama. Use `respx_mock` and `FakeLLM`.

## Still mocked

- **Explore map:** demand is live (SerpAPI). There is no supply data, and the events and institutions shown under a region are seed data.
- **Contributor flow:** auth, submissions, points, rewards and vouchers (`login()`, `reviewContribution()`, form handlers in `app.js`). Their seed data comes from `/api/static`, but all state is in-memory in the browser.

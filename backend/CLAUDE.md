# CLAUDE.md — backend

Guidance for Claude Code (and humans) working in `backend/`. The `/v1` API prose is in [README.md](README.md); deploying, AI providers and free tiers are in [DEPLOY.md](DEPLOY.md).

## What it is

The **DeveloperTangan backend** (the final demo backend; it replaces the old Ollama backend, which used to live in this same `backend/` folder). One FastAPI app with two APIs:

- **`/api`: for the DeveloperTangan frontend** (`../frontend/`, React + Vite, contract in `frontend/src/lib/api.ts`). Async analysis with progress stages: a BM25 RAG pipeline in which free cloud models judge each job requirement against your evidence, with grounding rules enforced in code. It also gives project ideas, learning resources and jobs (live from SerpAPI or seeded demo postings).
- **`/v1`: for programs** (the original Job Fit Analyzer). Synchronous; returns a scored `FitReport`. **Rules mode** (the default) uses the deterministic keyword taxonomy in `app/skills.py`; **AI mode** (`mode=ai`) has cloud models read the job, judge the evidence and suggest 3 projects.

Both use the same parsers (`app/parsers/`) and the same model chains (`app/llm/`, chosen by `LLM_PROVIDERS`).

**Pitch wording:** "free-tier cloud models (Groq, Cloudflare Workers AI, OpenRouter) with automatic fallback, and a rule-based matcher if they're all unavailable; your name and contact details are never sent to a model." Not "a local LLM" or Ollama: the root `CLAUDE.md`, `docs/idea.txt` and the slides still say that and are stale.

## Run / test

```bash
cd backend
source .venv/bin/activate              # or: uv venv && uv pip install -r pyproject.toml --group dev
cp .env.example .env                   # optional keys; read at startup (values already in the env win)
uvicorn app.main:app --reload          # http://127.0.0.1:8000/ (test form), /docs, /api/health
python -m pytest                       # respx + FakeLLM + canned responses: never the network or a real model
cd ../frontend && npm install && npm run dev   # → http://localhost:5173, Vite proxies /api to :8000
```

- **Offline demo** (no keys at all): `LLM_PROVIDERS=mock DATA_SOURCE=demo uvicorn app.main:app`. Models are "unavailable" for the pipeline's steps, so `/api` uses the rules fallback and seeded jobs.
- **Run a single worker.** `/api` analyses are in-process asyncio tasks that the frontend polls.
- **Separate origins.** A frontend on another origin needs `CORS_ORIGINS` (comma-separated), e.g. the Render static site. The dev proxy doesn't need it.

## Layout

```
app/main.py         lifespan (settings, SQLite, seed, shared httpx client, LLM, Pipeline), /v1 routes, build_profile,
                    error handlers: {"detail"} on /api, {"error": {...}} on /v1
app/web.py          the /api router: health, static, analyze (202) and analyze/{id} (polling), market and supply (+ refresh)
app/auth.py         /api/auth/* and /api/me*: email + password accounts, bearer tokens, saved profile links
app/config.py       pydantic-settings for /api (SERPAPI_*, DATA_SOURCE, DB_PATH, CORS_ORIGINS, ...); load_env() reads .env
app/db.py           SQLite: static_data, analyses, documents, chunks, job_cache, llm_cache (purged after SESSION_TTL_HOURS);
                    users, auth_tokens, user_links (not purged; tokens expire after AUTH_TOKEN_HOURS);
                    market and supply (the Explore map's latest snapshots, kept until the next refresh)
app/seed/           static.json (platforms, niches, events, resources, demo jobs, ...) + seed.py (re-seeds on change)
app/pipeline/       pipeline.py (stages + grounding rules), documents.py (parser output → RAG documents),
                    rules_fallback.py (FitReport → /api result), prompts.py, llm_schemas.py, result.py (the /api contract)
app/rag/            bm25.py (Lucene-style IDF), chunker.py
app/scrapers/       registry.py (route_urls, blocklist, retired platforms), leetcode.py, generic.py (trafilatura, SSRF-safe)
app/jobs/           serpapi.py (Google Jobs, cached, clean_description), demo.py (seeded postings), niche.py
                    market.py (Explore demand snapshot); app/supply/ (Explore supply: github.py, opendosm.py)
app/llm/            client.py (LLM.structured for /api, SQLite cache), chain.py (LangChain with_fallbacks + cooldowns),
                    openai_compat.py (ChatOpenAI transport), config.py (LLM_PROVIDERS presets, per-step chains), mock.py
app/models.py       /v1 shapes (FitReport, Profile, ...); app/job.py, scoring.py, narrative.py, skills.py: the rules engine
app/ai.py           /v1 AI mode (read_job, judge, project_ideas) on the same chains
app/parsers/        one parser per source; all raise ParserError(message, status)
app/static/         index.html: the /v1 hand-testing form served at /
tests/              conftest.py: canned HTTP router, FakeLLM, mock_github(respx_mock), settings/db fixtures
```

## `/api` reference (for the frontend)

| Method & path | Body | Returns |
|---|---|---|
| `GET /api/health` | | `{status, llm: {configured, providers: {understand, assess, projects, rank_jobs: [labels]}, config_problems}, data_source, serpapi_configured, kaggle_configured, github_token_configured}` |
| `GET /api/static` | | seed lists (`platforms, states, niches, events, communities, institutions, rewards, sample, ...`) + `retired_platforms` |
| `POST /api/analyze` | multipart: `profiles` (newline-separated links, max 12), `job` (text, a URL or just a role), `location` (a state, `all` or `Online`), `resume` (PDF/DOCX/TXT, ≤ 5 MB), optional `source` (`demo`\|`live`), optional `repos` (newline-separated GitHub repo names to deep-scan, max 30) | `202 {id}` |
| `GET /api/github/repos?user=` | | your public repos for the deep-scan picker: `{repos: [{name, description, language, stars, fork, pushed_at, topics, url}], scan_limit}`; 404 unknown user, 429 rate limit |
| `GET /api/analyze/{id}` | | `{id, status: queued\|running\|done\|error, stage, stage_label, stages[{key,label,state: pending\|running\|done}], warnings[], error, result}` |
| `POST /api/auth/signup` | JSON `{email, password, name?}` (password 8–128 chars) | `201 {token, user: {id, email, name}}`; 409 email taken |
| `POST /api/auth/login` | JSON `{email, password}` | `{token, user}`; 401 wrong email or password (one message for both); 429 after 5 failures for an email in 15 min |
| `POST /api/auth/logout` | Bearer | `204` |
| `GET /api/me` | Bearer | `{user, links: [{url, platform, added_at, last_used_at}]}` |
| `GET /api/me/links` | Bearer | `{links: [...]}`, most recently used first |
| `PUT /api/me/links` | Bearer, JSON `{links: [url, ...]}` (max 20; replaces the list, `[]` clears it) | `{links: [...]}`; 422 for a non-link or LinkedIn/Indeed/JobStreet |
| `GET /api/market` | | Explore map demand: `{status: ready\|refreshing\|empty\|disabled, message, refreshed_at, refresh_days, searches_used, warnings[], niches[], postings[]}`; each posting is a `Posting` plus `key`, `niche`, `state` (null if it only says "Malaysia" or is remote) and `source` (`map`\|`analysis`) |
| `POST /api/market/refresh` | | `202`; at most once an hour (`429`), `400` without `SERPAPI_KEY` or with `DATA_SOURCE=demo` |
| `GET /api/supply` | | Explore map supply: `{status: ready\|refreshing\|empty, message, refreshed_at, refresh_days, progress, warnings[], niche_languages, github, workforce}` |
| `POST /api/supply/refresh` | | `202`; at most once an hour (`429`) |

- **Inputs.** You need at least one link or a resume.
- **Links.** Routed on the server (`route_urls`): GitHub, GitLab, Stack Overflow, Codeforces, Hugging Face and Kaggle go to the parsers, LeetCode to its GraphQL scraper, and any other host to the generic page reader (CTFtime, itch.io, Credly, Devpost, personal sites).
  - Non-links, a second profile on the same platform, blocked hosts (LinkedIn, Indeed, JobStreet) and retired ones (picoCTF) become **warnings**, not errors.
  - Kaggle without credentials is skipped with a warning.
- **Location** only changes the jobs search (`"{title} {state}"`; `Online` asks for remote postings).
- **Errors** are `{"detail": "..."}` (422 validation, 413 resume too large, 404 unknown or expired id). A failed run is `status: "error"` with `error` set.
- **Stages:** `scrape, understand, index, assess, projects, resources, jobs`.
- **Accounts** (`app/auth.py`). Send the token from signup/login as `Authorization: Bearer <token>`.
  - **Saved links:** `PUT /api/me/links` sets them. `POST /api/analyze` with a valid token also saves the analysis's links
    (the 20 most recently used are kept). A missing or bad token there is ignored: the analysis runs anonymously.
  - **Temporary:** accounts live in the same SQLite file as analyses, which is under /tmp on Render, so a restart,
    redeploy or wake from sleep deletes them all. On a 401 (`Log in again.`), drop the stored token and show login.
  - **Storage:** passwords are scrypt hashes; only a SHA-256 of each token is stored. Tokens expire after
    `AUTH_TOKEN_HOURS` (default 168). Account emails and names never reach the pipeline or a model.
  - **Later:** to make accounts outlive restarts, move the account block of `app/db.py` to a hosted database.

### Result (`app/pipeline/result.py` `AssessmentResult`, exactly frontend's `AssessmentResult`)

```js
{ title, niche, seniority: "entry"|"mid"|"senior",
  skills:    [{ name, tier: 1|2|3, requirement, coverage, next_steps: [string], evidence: [{ source, label, url, snippet, note, kind }] }],
  projects:  [{ title, tags: [skillName], duration, description, steps: [string], proof }],
  resources: [{ title, type, description, duration }],
  jobs:      [{ title, company, location, salary, tier, description, url, highlights: [{ title, items }], schedule, posted, via, remote }] }
```

- **Skill tiers:** 3 = Strong, 2 = Partial, 1 = Evidence gap.
- **Job tiers:** 3 = Ready to apply, 2 = Nearly ready, 1 = Stretch.
- **Evidence URLs:** resume evidence has `url: ""`; render it as plain text.
- **Changing the contract:** if you change it, change `result.py`, `frontend/src/lib/api.ts` and this file together. Don't add fields the frontend doesn't read.

### Pipeline (`app/pipeline/pipeline.py`, ported from the old Ollama backend)

1. **scrape.** `route_urls`, then job-fit's `build_profile` (the parsers; `follow_links` off), LeetCode and generic pages, all concurrently.
   - The owner of a GitHub repo linked from the resume is added when no GitHub link was given.
   - `documents.py` turns parser output into RAG documents. The resume header is reduced to full sentences, so no name or contacts.
   - The merged `Profile` is kept for the rules fallback.
2. **understand.** LLM → title, niche (snapped to a seeded niche by `snap_niche`/`classify_niche`), seniority, and 4–6 requirements. A role-only job keeps its own title (`grounded_title`).
3. **index.** Chunk the documents, store them in SQLite, and build BM25.
4. **assess.** One LLM call per requirement, over 6 BM25 chunks (`diverse_top`: at most 2 per document; up to 3 proof chunks, the rest claims).
   - **Cleanup:** unknown chunk ids and self-rejecting citations are dropped (`rejects_itself`), and so are steps your repo already shows (`drop_shown_steps`). `tidy_feedback` applies too.
   - **Claims vs proof:** `cap_claims` keeps a skill shown only by your own description at tier 2.
     - **Claims** (`CLAIM_KINDS`): `repo` (README), `resume`, `profile`, `page` (your site).
     - **Proof:** `repo-stats` (measured languages, stars, topics), `notebook`, `model`, `dataset`, `space`, `answer`, `stats` (Codeforces, LeetCode, CTFtime), `credential` (Credly), `project-page` (Devpost, itch.io).
     - **Deep scan:** with `repos`, the GitHub profile is limited to those repos, and `GitHubParser.read_code` adds `code`/`config` documents (proof): per repo, one API call for the file tree, then up to `CODE_FILES` source and `CONFIG_FILES` config files from raw.githubusercontent.com (no API quota), chosen by `pick_files` (no vendored dirs, forks, minified or oversized files; tests last). At most `SCAN_REPOS` repos. Without `repos`, no source code is read: measured repo facts are the proof.
5. **projects.** 3 ideas at `PROJECTS_TEMPERATURE`, each in a different problem area. Duplicates of your repos are dropped, and tags are snapped to skill names.
6. **resources.** No LLM: BM25 over the seeded catalog, ranked against your gap skills.
7. **jobs.** Live or demo postings (below), BM25-ranked against your strong skills, then LLM readiness tiers for the top 5. `cap_job_tier` and `required_years` override the LLM.

**Rules fallback.** When every model fails for `understand` or `assess` (`LLMUnavailable`), `rules_fallback.py` scores the `Profile` with the `/v1` rules engine and converts it.
- Tier mapping: strong → 3, moderate → 2, weak/missing → 1. Projects come from the narrative's next steps.
- A warning says the rule-based matcher was used.
- If only projects or job ranking fail, projects fall back to the rules ones, and jobs get tier 2 before the caps.

### Explore map: live demand and supply

Both are snapshots refreshed in the background: a `GET` starts a refresh when its snapshot is older than `MARKET_REFRESH_DAYS` / `SUPPLY_REFRESH_DAYS` (7) or missing, answers `status: "refreshing"`, and the frontend polls. The refresh buttons (`POST …/refresh`) are limited to one an hour.

- **Demand** (`app/jobs/market.py`, ported from the old backend): one SerpAPI search per niche per page (`MARKET_PAGES_PER_NICHE` 2 × 6 niches = 12 searches a refresh). Postings that Analyze runs already fetched (`job_cache`) are merged in for free. Each posting gets a niche (from its query, or `classify_niche` for Analyze postings) and a state from its location text (`classify_state`). A failed refresh never replaces a good snapshot. No `SERPAPI_KEY`, or `DATA_SOURCE=demo` (the free Render deploy, whose `/tmp` database is wiped on every restart): `status: "disabled"` and no searches.
- **Supply** (`app/supply/`): GitHub user search counts per state and niche (`github.py`: location terms per state, niches via `language:`; Cybersecurity has no language signal, so it is `null`, never 0) plus OpenDOSM workforce figures as context (`opendosm.py`, data.gov.my, no key). About 216 searches a refresh, paced on GitHub's rate-limit headers: ~7 min with `GITHUB_TOKEN`, ~22 without. A refresh that stops early keeps the last complete counts and is retried after an hour. It is a proxy for developers who show their work publicly, not a census.

### Jobs: demo or live

- **Default:** `DATA_SOURCE=demo|live`. Unset means `live` when `SERPAPI_KEY` is set, otherwise `demo`.
- **Per request:** a `source` form field overrides the default. frontend doesn't send it yet: a teammate's toggle may add it.
- **Live** goes through `search_jobs`, which is cached 24 h because the free plan has 250 searches a month. With no key it returns `jobs: []` plus a warning.
  - An empty answer is cached for only 1 h (`EMPTY_CACHE_SECONDS`), and still comes with its "No live job postings found" warning. Failures (timeouts, quota, a rejected key) are never cached.
  - Searches get their own 45 s timeout (`SEARCH_TIMEOUT`): Google Jobs is often slower than the shared client's 20 s.
- **Demo** returns the seeded postings for the niche (all of them if the niche has none), with `via: "Sample data"`, `url: ""` and a warning. Postings are never invented.

### Models (`app/llm/`)

- **Chains:** each step has a chain from `LLM_PROVIDERS` (or `LLM_PROVIDERS_<STEP>`; `/api` steps: `UNDERSTAND`, `ASSESS`, `PROJECTS`, `RANK_JOBS`).
  - Each provider is a LangChain `ChatOpenAI` (OpenAI-compatible APIs).
  - The providers are joined with `with_fallbacks`. A provider that failed rests 60 s (10 min after a rejected key), and a per-minute limit up to `LLM_MAX_WAIT` is waited out.
- **Calls:** judgements use temperature 0; projects use `PROJECTS_TEMPERATURE`. Every validated `/api` answer is cached in SQLite (`llm_cache`), keyed by chain, schema, prompts and temperature.
- **Models in tests:** `LLM_PROVIDERS=mock` answers only the `/v1` steps. The pipeline's steps then fail over to the rules fallback, which is fine for offline demos.

## `/v1` API reference (for programs)

Base URL: `http://127.0.0.1:8000`. Everything under `/v1` needs `X-API-Key: <key>` **only when** `API_KEYS` is set (check `auth_required` in `/health`).

| Method & path | Body | Returns |
|---|---|---|
| `GET /health` (also `/v1/health`) | | `{status, api_version, auth_required, sources[], configured{github_token, gitlab_token, stackexchange_key, kaggle, ai}, ai_providers, ai_config_problems}` |
| `POST /v1/analyze` | `multipart/form-data` (use this for resume uploads) | `FitReport` |
| `POST /v1/analyze/json` | JSON `AnalyzeIn` | `FitReport` |
| `POST /v1/profile` · `/v1/profile/json` | the same sources, no job | `Profile` |
| `POST /v1/job/parse?mode=rules\|ai` | JSON `{title, description}` | `JobRequirements` |

Use `configured.ai` to decide whether to show a "Use AI" toggle, and `configured.kaggle` to decide whether Kaggle links are accepted.

### `/v1` analyze inputs

| Field (form = JSON name) | Rules |
|---|---|
| `job_title` (JSON: `job.title`) | **required**, 2–200 chars |
| `job_description` (JSON: `job.description`) | **required**, 50–50,000 chars: the full posting text. Job URLs are **not** read |
| `github_username`, `gitlab_username`, `huggingface_username`, `codeforces_handle`, `kaggle_username` | a username **or** a profile link |
| `stackoverflow_user` | profile link `stackoverflow.com/users/<id>/…` or the numeric id |
| `website_urls` | form: comma/newline separated; JSON: list. Max **5**. Links to GitHub/Kaggle/SO/… on the site are followed when `follow_links` (default true) |
| `resume` | form: file. JSON: `{filename, content_base64}` or `{text}`. **PDF, DOCX, TXT/MD** only (no `.doc`), max 5 MB |
| `mode` | `"rules"` (default) or `"ai"` |

You need at least one source. Blank values and Swagger's `"string"` placeholder count as "not given".

```js
const form = new FormData();
form.append("job_title", "Junior ML Engineer");
form.append("job_description", jobText);           // ≥ 50 chars
form.append("github_username", "https://github.com/octocat");
form.append("website_urls", "https://ctftime.org/user/123\nhttps://me.dev");
if (file) form.append("resume", file);
form.append("mode", useAi ? "ai" : "rules");
const res = await fetch(`${API}/v1/analyze`, { method: "POST", body: form /*, headers: {"X-API-Key": KEY} */ });
const body = await res.json();
if (!res.ok) throw body.error;                     // {code, message, details}
```

### `/v1` errors

Every error is `{"error": {"code", "message", "details"}}`.

| Status | `code` | When / what to show |
|---|---|---|
| 400 | `no_sources` | no profile, website or resume |
| 400 | `too_many_urls` | more than 5 `website_urls` |
| 400 | `all_sources_failed` (from a parser) | e.g. a malformed profile link; `details` = `{"github:<value>": "reason"}` |
| 401 | `unauthorized` | `API_KEYS` set and the key is missing or wrong |
| 413 | `resume_too_large` | resume > 5 MB |
| 422 | `invalid_request` | validation; `details[] = {field, message}`, so show them inline per field |
| 404/422/429/502 | `all_sources_failed` | every source failed; `details` has one message per source. 429 = GitHub rate limit (set `GITHUB_TOKEN`) |

**Partial failures don't fail the call.** Show `profile.warnings`, `job.warnings` and `analysis.warnings` to the user.

**Latency:** rules mode takes a few seconds (network-bound). AI mode makes 3 model calls and can take **up to ~2 min** when a free-tier per-minute limit has to be waited out. The request is synchronous (no job id or polling), so show a loading state and use a long fetch timeout. AI answers are cached for a day, so a repeat is fast.

## `FitReport` cheat sheet

```js
{ overall_score: 0..100, verdict: "strong fit"|"partial fit"|"weak fit",   // strong ≥ 75, partial ≥ 50
  skill_matches: [{ skill,            // "Python" or "Go or Java" (any-of group)
                    required: bool,   // false = nice-to-have
                    status: "strong"|"moderate"|"weak"|"missing", strength: 0..1,
                    reason,           // AI mode only: one sentence
                    evidence: [{ source,   // "github"|"gitlab"|"stackoverflow"|"codeforces"|"huggingface"|"kaggle"|"website"|"resume"|"inferred"
                                 kind,     // code|work|project|answers|competition|listed|mention|inferred
                                 detail,   // "repo kv-store (Rust, 87% of code, 42★)"
                                 url,      // may be null (resume): render as plain text
                                 location, // "Resume › Experience › Data Analyst | Acme"
                                 quote,    // the exact line / README sentence
                                 weight, via }] }],
  strengths: [string], gaps: [string], recommendations: [string],
  narrative: { headline, summary, strengths, gaps, how_scored,       // plain paragraphs, no markdown
               next_steps: [{ skill, priority: "high"|"medium"|"stretch", title, why, how, effort }] },
  project_ideas: [{ difficulty: "easy"|"medium"|"hard", title, skills, why, steps, effort, builds_on,
                    tutorials: [{ title, url, languages, category }] }],   // AI mode only; [] in rules mode
  bonus: { points, max_points, earned, explanation } | null,
  components: { [name]: { score, weight, explanation } },
  job: { title, required_skills, required_any, preferred_skills, min_years, seniority, education_level,
         read_by: "rules"|"ai", not_analysed, warnings },
  profile: { sources, skills, projects, experience, education_level, total_years_experience, links, warnings },
  analysis: { requested_mode, mode: "rules"|"ai"|"mixed", ai_steps, warnings, usage } }
```

`app/models.py` is the source of truth. If you change it, update this cheat sheet.

## Conventions

- **Errors.** `/api` errors are `{"detail": ...}`; `/v1` errors go through `ApiError` → `{"error": {code, message, details}}`.
- **Failures are warnings.** Parsers and scrapers raise `ParserError`/`ScrapeError` with a human-readable reason. One failing source becomes a warning, never a failed analysis (on `/v1`, unless every source fails).
- **The model decides; the code enforces grounding.**
  - **Evidence:** only chunk ids that BM25 retrieved for that requirement count, with one row per source document. A skill with no valid citation is tier 1, "No matching evidence".
  - **Proof:** Strong needs proof, not only your own description.
  - **No invention:** never let a model invent URLs, companies, postings or resources.
  - **`/v1` AI checks:** quotes must be in the posting, ratings must cite existing evidence ids, and tutorials come from the bundled catalog.
- **Model calls.** Every `/api` model call goes through `LLM.structured(schema, system, user, temperature, task=...)`. Keep schemas small and flat.
- **Wording.** Text shown to the user is in the second person ("you", "your repo"), never "the candidate".
- **Scraping.** Don't scrape LinkedIn, Indeed or JobStreet (blocklist). Don't work around picoCTF/CyLab's bot check (retired). Pages are fetched SSRF-safely: public IPs only, every redirect hop checked, 2 MB cap.
- **Tests.** Tests never touch the network or a real LLM: use respx, the canned router, `FakeLLM` and the mock provider.
- **Secrets.** Never commit `.env`, Kaggle tokens, provider keys or `*.db` (`data/` is git-ignored).

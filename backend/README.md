# Profile ↔ Job Fit Analyzer: the DeveloperTangan backend

This service has two APIs:

- **`/api`** is for the DeveloperTangan web app (`../ui-preview`). You send profile links, a resume and a target job; the API returns `202 {id}`, and you poll `GET /api/analyze/{id}`. Free cloud models judge each requirement against BM25-retrieved evidence, and grounding rules are enforced in code. The result also includes project ideas, learning resources, and jobs (live from SerpAPI, or seeded demo postings). The contract, pipeline and grounding rules are in [CLAUDE.md](CLAUDE.md).
- **`/v1`** is for programs. It is the Job Fit Analyzer described below.

Parses a candidate's **GitHub, GitLab, Stack Overflow, Codeforces, Hugging Face, Kaggle**, personal **websites** and **resume** (PDF, DOCX or TXT) into one profile, then scores it against a **job** given as a **title and description**. Both are required; job links are not read. The result includes a plain-language report (summary, strengths, gaps, next steps). An optional **AI mode** lets a cloud model (free tiers by default, switchable by configuration) read the job, judge the evidence and suggest three portfolio projects for the job: easy (a weekend), medium (just enough to close the gaps) and hard (an overkill showcase).

**Deploying, costs and free tiers:** see [DEPLOY.md](DEPLOY.md). The default setup costs $0.

**Web page:** http://127.0.0.1:8000/ is a friendly form for trying it by hand. **API docs:** http://127.0.0.1:8000/docs.

Everything is exposed as an HTTP API for other programs to call. Interactive docs are at `/docs`, and the machine-readable OpenAPI schema is at `/openapi.json`, from which clients can be generated in any language.

## Run

```bash
source .venv/bin/activate
uv pip install -r pyproject.toml      # deps already installed in .venv
export GITHUB_TOKEN=ghp_...            # optional: 60 → 5,000 GitHub requests/hour
uvicorn app.main:app --reload          # add --host 0.0.0.0 to accept calls from other machines
```

| Env var | Effect |
|---|---|
| `GITHUB_TOKEN` | Raises GitHub's rate limit from 60 to 5,000 requests/hour |
| `GITLAB_TOKEN` | Higher GitLab rate limits |
| `STACKEXCHANGE_KEY` | Raises Stack Overflow's limit from 300 to 10,000 requests/day (register a free app at stackapps.com) |
| `KAGGLE_API_TOKEN` (or `KAGGLE_USERNAME` + `KAGGLE_KEY`) | **Required for Kaggle**: Kaggle → Settings → API → Create New Token |
| `API_KEYS` | Comma-separated keys. When set, every `/v1/*` call needs the header `X-API-Key: <key>` |
| `CORS_ORIGINS` | Comma-separated origins allowed to call from a browser, e.g. `http://localhost:3000` |
| `LLM_PROVIDERS` | Enables AI mode: providers to try in order, e.g. `groq,cloudflare` (free tiers), or `mock` for offline demo answers. Empty: AI mode off. Each provider's keys and every other `LLM_*` setting are in [DEPLOY.md](DEPLOY.md) |
| `GROQ_API_KEY`, `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`, `OPENROUTER_API_KEY` | Keys for the free AI providers |
| `SERPAPI_KEY` | `/api` live jobs (SerpAPI Google Jobs, free plan 250 searches/month, cached 24 h) |
| `DATA_SOURCE` | `/api` jobs: `demo` (seeded postings) or `live`; a request's `source` field overrides it. Unset: `live` with a `SERPAPI_KEY`, else `demo` |
| `DB_PATH`, `SESSION_TTL_HOURS` | `/api` SQLite store (analyses, evidence, model and job caches) and how long rows live (default 6 h) |

`.env.example` lists every variable; a `.env` file in this folder is read at startup.

## AI mode

Send `"mode": "ai"` (JSON), `mode=ai` (form) or tick **Use AI** on the web page. The default is `"rules"`: fast, free and deterministic.

| Step | Rules mode | AI mode | How the AI's answer is checked |
|---|---|---|---|
| Read the job | headings and phrases ("a plus") | The model reads the posting, including implied skills ("build dashboards in Power BI") and skills outside the taxonomy | every requirement must quote words that are really in the posting, or it is dropped |
| Judge the evidence | keyword matches with fixed weights | The model reads your resume lines, repos, models and answers and rates each requirement strong / moderate / weak / missing, with a one-sentence reason | every rating must cite evidence IDs that exist; a rating without valid evidence counts as missing |
| Suggest projects | one fixed idea per missing skill | three projects for this job (easy: a weekend; medium: just enough to close the gaps; hard: an overkill showcase), extending one of your projects when that fits, with guides from [build-your-own-x](https://github.com/codecrafters-io/build-your-own-x) | guides must come from the bundled catalog (`app/data/build_your_own_x.json`, refresh with `python tools/update_byox.py`); `builds_on` must name one of your projects |

Code still fetches every fact and computes the score with the same formula, so the AI changes *what* is judged, not how points are added up. The job is read by the model while the profiles are being fetched.

**Models:** chosen by `LLM_PROVIDERS` (see [DEPLOY.md](DEPLOY.md)). Built in: Groq, Cloudflare Workers AI, OpenRouter, Gemini, Ollama and a `mock` provider; any other OpenAI-compatible cloud can be added with environment variables, and anything else through the small provider interface in `app/llm/base.py`. Each step can use a different model.

**Fallbacks:** providers are tried in order. If all of them fail for a step (no keys, free quota used up, an answer that fails the checks), that step uses the rules and the call still succeeds. `analysis` in the response says what happened: `mode` (`ai`, `mixed` or `rules`), `ai_steps`, `warnings`, and `usage` (calls, tokens, which `provider/model` answered each step, and which steps were `cached`). The same job and profile give the same report: AI answers are cached for a day (see DEPLOY.md).

**Cost and time:** $0 on free tiers, which allow roughly 10–25 AI analyses a day (details in DEPLOY.md). Three model calls; up to about two minutes when a per-minute limit has to be waited out. Prompts are kept compact (`LLM_MAX_PROMPT_CHARS`), and only about 25 relevant tutorials are sent, not the whole catalog.

**Privacy:** in AI mode the job posting, resume lines and profile details are sent to the configured provider. The resume header (name, contact details) is never sent, and emails and phone numbers are masked. Rules mode sends nothing anywhere except the public profile APIs.

## API (v1)

| Endpoint | Body | Returns |
|---|---|---|
| `POST /v1/analyze` | multipart form: `job_title`*, `job_description`*, any profile fields (below), `website_urls`, `resume` (file) | `FitReport` |
| `POST /v1/analyze/json` | JSON, see below | `FitReport` |
| `POST /v1/profile` · `/v1/profile/json` | the same sources without a job | `Profile` |
| `POST /v1/job/parse` | JSON `{title*, description*}`; `?mode=ai` to read it with the AI model | `JobRequirements` |
| `GET /health` | | status, API version, which optional credentials are configured, and the AI providers per step (`ai_providers`, `ai_config_problems`) |

\* required. `job_title` is 2–200 characters; `job_description` is 50–50,000 characters (the full posting). Analyze also needs at least one source.

**Profile fields** (each accepts a username *or* a profile link):

| Field | Platform | What it reads (official API) |
|---|---|---|
| `github_username` | GitHub | repos: languages, topics, README, stars, recency |
| `gitlab_username` | GitLab | projects: languages, topics, stars, recency |
| `stackoverflow_user` | Stack Overflow | top tags with answer scores (needs the profile link or numeric ID, since display names aren't unique) |
| `codeforces_handle` | Codeforces | rating and rank → Algorithms; languages of accepted solutions; problem topics |
| `huggingface_username` | Hugging Face | models, datasets and Spaces: frameworks (PyTorch…) and tasks (NLP, vision…) |
| `kaggle_username` | Kaggle | public notebooks and datasets (needs `KAGGLE_*` on the server; medals aren't in the API) |
| `website_urls` | any site | page text and links to the profiles above, which are read too (`follow_links`) |

**JSON request** (best for programs):
```json
{
  "job": {"title": "Data Analyst Intern", "description": "Requirements\n- Python and SQL\n..."},
  "github_username": "octocat",
  "stackoverflow_user": "https://stackoverflow.com/users/22656/jon-skeet",
  "codeforces_handle": "tourist",
  "website_urls": ["https://example.dev"],
  "resume": {"filename": "cv.pdf", "content_base64": "<base64 of the file>"},
  "mode": "rules"
}
```
`resume` can instead be `{"text": "plain resume text"}`. Every field except `job` is optional, but at least one source is needed.

**Form request** (best for file uploads):
```bash
curl -X POST localhost:8000/v1/analyze \
  -F job_title="Data Analyst Intern" \
  -F job_description="$(cat job.txt)" \
  -F github_username=octocat \
  -F resume=@cv.pdf
```

**Python client** (standard library only): [`examples/client.py`](examples/client.py)
```bash
python examples/client.py --title "Data Analyst Intern" --description job.txt --resume cv.pdf --github octocat
```
```python
from examples.client import analyze, ApiError
report = analyze("Data Analyst Intern", job_text, resume_path="cv.pdf", github="octocat")
print(report["overall_score"], report["verdict"], report["gaps"])
```

**JavaScript:**
```js
const res = await fetch("http://127.0.0.1:8000/v1/analyze/json", {
  method: "POST",
  headers: { "Content-Type": "application/json" /*, "X-API-Key": KEY */ },
  body: JSON.stringify({ job: { title, description }, github_username: "octocat", resume: { text: resumeText } }),
});
const body = await res.json();
if (!res.ok) throw new Error(`${body.error.code}: ${body.error.message}`);
```

**Errors** always have the same shape, with the HTTP status set accordingly:
```json
{"error": {"code": "invalid_request", "message": "job_description: required: paste the full job posting",
           "details": [{"field": "job_description", "message": "required: paste the full job posting"}]}}
```
| Status | `code` | When |
|---|---|---|
| 400 | `no_sources`, `too_many_urls` | no profile source given; more than 5 URLs |
| 401 | `unauthorized` | `API_KEYS` is set and the key is missing or wrong |
| 404 / 4xx / 5xx | `all_sources_failed` | every source failed; `details` has one message per source |
| 413 | `resume_too_large` | resume over 5 MB |
| 422 | `invalid_request` | missing or invalid fields (`details` lists them) |
| 429 | `all_sources_failed` | GitHub rate limit; set `GITHUB_TOKEN` |

If only *some* sources fail, the call still succeeds and each failure is listed in `profile.warnings`.

**Reading a `FitReport`:** `narrative` is the report in plain language, ready to show a person: `headline`, `summary`, `strengths`, `gaps` and `how_scored` paragraphs, plus `next_steps` (each with `title`, `why`, `how`, `priority` high/medium/stretch and `effort`). The structured fields are for programs: `overall_score` (0–100, bonus included) and `verdict` (strong ≥ 75, partial ≥ 50, else weak); `components` (each has a score, weight and explanation; the weights sum to 1); `bonus` (`points`, `max_points`, `earned` and `explanation` for nice-to-have skills, or null); `skill_matches` (each with `evidence`: `source`, `kind`, `detail`, `weight`, plus a reference saying where it shows: `url` for online sources such as the repository or notebook, `location` such as `Resume › Experience › Data Analyst | Acme`, and `quote`, the exact words, such as the resume line or README sentence); `strengths`; `gaps`; `recommendations`; `job` (requirements as parsed, plus `read_by`, `not_analysed` (requirements left out because they aren't coding skills) and `warnings`); `profile` (the merged evidence, plus `warnings`). In AI mode, each skill match also has a `reason`, `project_ideas` lists the suggested projects (`difficulty`, `title`, `why`, `steps`, `effort`, `builds_on`, `tutorials`), and `analysis` describes what the AI did.

Tests: `python -m pytest`. They use canned HTTP responses and never call real services.

## How it works

```
GitHub API ─┐
Website ────┼─► SourceProfile (one per source) ─► merge ─► Profile ─┐
Resume ─────┘   skills → [Evidence{kind, weight}]                    ├─► score_fit ─► FitReport
Job title + description ─► JobRequirements (required / any-of / preferred) ───┘
```

- **Skills** (`app/skills.py`): about 140 skills with aliases, including quantum, hardware, robotics, research and math. Matching is by keyword, with care around ambiguous names: `Go`, `R`, `C`, `React`, `REST` vs "the rest of", `Java` vs `JavaScript`. Implications decay per hop: Next.js → React (×0.5) → JavaScript (×0.25).
- **Evidence kinds**: `code` (repos, notebooks, models), `work` (resume experience section), `project` (projects, papers, datasets), `answers` (upvoted Stack Overflow answers), `competition` (Codeforces), `listed` (skills section), `mention` (website or bio), `inferred`. A skill counts as *demonstrated* only through code, work, a project, answers or competition. Inferred evidence counts if its source skill was demonstrated: PostgreSQL used at work ⇒ SQL.
- **Strength** = `1 − e^(−Σ weights)`: several independent pieces of evidence add up, with diminishing returns. Strong ≥ 0.6, moderate ≥ 0.3.
- **GitHub**: forks and archived repos are skipped. Each repo is weighted by stars, recency and size. Language share (from the languages API), topics, the description and the README all count as evidence, keeping the strongest per skill per repo. Results are cached for 10 minutes.
- **Website**: SSRF-safe fetch: only public IPs, every redirect hop checked, 2 MB cap. Scripts and navigation are removed before extracting skills. Links to GitHub, LinkedIn, Scholar, ORCID, Kaggle, Hugging Face and LeetCode profiles are collected, and a linked GitHub profile is parsed automatically.
- **Resume**: split into sections by heading. Date ranges such as "Mar 2021 – Present" or "2019 - 2021" give job entries and total years, with overlapping jobs counted once. Degree level is detected too.
- **Job**: required, preferred and ignored ("About us", "Benefits") sections, plus line-level hints ("a plus", "familiarity with"). "Go **or** Java" becomes an any-of group. Also reads years of experience, seniority (from the title), and degree level with "or equivalent" handling; these are returned but not scored. Postings pasted without line breaks are split into sentences, and inline headings are detected. If the description names fewer than 3 skills, a role template for the title adds preferred skills (backend, ML, quantum, robotics, FPGA, security…).
- **Coding skills only**: the analyzer looks for coding shortcomings, not a verdict on the person. Requirements that aren't coding skills are left out and listed in `job.not_analysed`: spoken languages, soft skills, business or domain knowledge, office and BI tools (Excel, Power BI, Tableau), maths and statistics, research, and ways of working (Agile). The taxonomy decides for skills it knows (`is_coding` in `app/skills.py`); in AI mode the model flags the rest. Years of experience and degrees are still read and returned, but not scored.
- **Score** (0–100): skills 70% and projects and real-world evidence 30%, both from the **required** skills. **Nice-to-have** skills are a bonus: up to +10 points on top, scaled by how strongly each one shows, and missing ones never lower the score. The total is capped at 100. If a posting lists only nice-to-haves, they form the base score instead and there's no bonus. A component that doesn't apply is dropped and the weights re-normalized. The score is capped below 50 if more than half of the required skills are missing. The report includes strengths, gaps and project-style recommendations.

## Known limits / next steps

- Rules mode: keyword matching misses skills with no name in the taxonomy and some context ("no Java experience" still counts as Java). AI mode handles these; compare the two on real postings before relying on either.
- AI mode is tested against canned answers and mock provider servers, not yet against live providers.
- GitHub: reads only the first 100 repos and doesn't analyze contributions to others' repos (PRs or commits). The GraphQL `contributionsCollection` would add those.
- Websites that render with JavaScript show almost no text; this is flagged as a warning. LinkedIn is not scraped: use the user's LinkedIn data export or a PDF of the profile.
- The SSRF check resolves DNS before connecting, so DNS rebinding is still possible. For production, pin the resolved IP or fetch through an egress proxy.
- Scanned (image-only) PDF resumes need OCR.
- Weights and thresholds are hand-tuned. Calibrate them on a set of labeled profile/job pairs.
- `/api` reads no source code (the old Ollama backend did): measured repo facts (languages, stars, topics) count as proof, and README text stays a claim, capped at Partial. Reading a few source files per repo would let real code earn Strong.
- `/api` analyses run as in-process tasks: run one worker, and a restart loses in-flight analyses.

# CLAUDE.md

Guidance for Claude Code (and humans) working in this repo. The backend has its own, more detailed guide:
[`backend/CLAUDE.md`](backend/CLAUDE.md). Read it before changing anything in `backend/`.

## Product

**DeveloperTangan** ("See yourself the way employers do"): an evidence-based upskilling tool for Malaysian tech
students and graduates.

1. You link your public profiles (GitHub, GitLab, Kaggle, Hugging Face, LeetCode, Codeforces, Stack Overflow,
   CTFtime, itch.io, Credly, Devpost), optionally upload a resume, and add a target job.
2. Each job requirement is rated against the evidence found in your work (Strong, Partial or Evidence gap).
3. You get a plan to close the gaps (projects, journeys with check-ins), plus events, learning resources and jobs
   that fit your current level. Contributors earn points for sending in events, which they spend in a rewards shop.

**Pitch wording:** "free-tier cloud models (Groq, Cloudflare Workers AI, OpenRouter) with automatic fallback, and a
rule-based matcher if they're all unavailable; your name and contact details are never sent to a model." Not "a
local LLM" or Ollama: `docs/idea.txt` and the slides still say that and are stale.

Design references: `docs/developertangan-user-flow-new.md` (the user flow and verification design), `docs/idea.txt`
(the original spec), `docs/slide_ok.html` (the pitch deck), `readme_draft.md` (an architecture overview draft).

## Repo map

```
frontend/     THE WEB APP. React 19 + TypeScript + Vite, Tailwind v4, shadcn/ui, Magic UI. Runs as a demo on
              bundled dummy data; deployed as a static site. Details in frontend/README.md.
backend/      FastAPI service: /api for the web app, /v1 for programs. Free cloud LLMs through LangChain
              with_fallbacks, BM25 RAG, rules fallback. See backend/CLAUDE.md, README.md, DEPLOY.md.
docs/         Design docs: the user flow, the original spec (idea.txt), the pitch deck (slide_ok.html)
              and the original background pattern SVGs.
map-demo/     Offline Malaysia map generator (map.py, needs shapely) and a standalone demo. Synthetic data.
render.yaml   Render Blueprint: backend as `developer-tangan-api`, frontend/ as the `developer-tangan` static site.
```

## The web app (`frontend/`)

A working demo of the site. It began as a port of a vanilla-JS prototype (removed; it's in git history before the
rename) and is now the only frontend. Paths below are relative to `frontend/`.

- **Dummy data by default.** Every page runs on data bundled with the app; new features use it too. Only the Live
  API switch (below) brings in the backend.
  - `src/data/demo.json` is the sample data; edit it directly.
  - `src/lib/demo.ts` holds the types and the ported logic: sample analysis, job reading, ranking past work,
    the gap-closing plan and evidence strength. `src/lib/journeys.ts` holds journeys and simulated check-ins.
  - `src/lib/store.ts` holds in-memory state: accounts, the signed-in session, saved analyses, journeys, points,
    tickets and the event feed. A reload starts over.
- **Live API** (top bar) is off by default. On, the Explore map shows live supply and demand (`/api/supply`,
  `/api/market`), and your own Analyze runs go to `/api/analyze`: the picker lists your real GitHub repos
  (`/api/github/repos`), and the ones you tick are deep-scanned, code included. `fromLiveResult` in `src/lib/demo.ts`
  adapts the result; projects' steps become journey criteria, and there are no competitions). Try an example always uses the
  sample, and so does everything else. Each live analysis spends up to one SerpAPI search on jobs (cached per title and
  location) unless the backend runs with `DATA_SOURCE=demo`.
- **Pages** (hash routes in `src/App.tsx`): `#home`, `#analyze`, `#explore`, `#community`, `#contribute`,
  `#rewards`, `#login`, `#profile`. Contribute, Rewards and Profile need a login (`PROTECTED_ROUTES`), and
  Contribute and Rewards only appear in the top bar once you're signed in. Every page but Home is lazy-loaded.
- **Demo account:** "Continue with the demo account" on the login page (Aisyah Rahman), or **Try an example** on
  Analyze, signs you in with linked accounts, saved analyses and a journey in progress.

## Running

```bash
# the web app (no backend needed)
cd frontend && npm install && npm run dev          # → http://localhost:5173
npx tsc -b && npx oxlint src && npm run build      # check before committing

# the backend (optional: only the Live API switch uses it). Vite proxies /api to :8000
cd backend && source .venv/bin/activate            # or: uv venv && uv pip install -r pyproject.toml --group dev
cp .env.example .env                               # optional keys: GROQ_API_KEY, SERPAPI_KEY, GITHUB_TOKEN, ...
uvicorn app.main:app --reload                      # → http://127.0.0.1:8000 (/docs, /api/health)
python -m pytest                                   # never touches the network or a real model
LLM_PROVIDERS=mock DATA_SOURCE=demo uvicorn app.main:app   # offline: rules fallback and seeded jobs
```

To preview phone layouts, use the browser's device toolbar (F12, then Ctrl+Shift+M) on the Vite dev server.

## Deployment

`render.yaml` deploys two free services. `VITE_API_BASE` (the backend's URL, baked in at build time) and
`CORS_ORIGINS` (the static site's URL) are set to the default Render URLs; keep them in sync if a service is renamed.
The backend runs with `DATA_SOURCE=demo` and its SQLite database under `/tmp`, so restarts wipe accounts and caches.
Free services sleep after 15 minutes: open `/api/health` a few minutes before a demo. Details: `backend/DEPLOY.md`.

## Conventions

- **frontend code style:**
  - TypeScript, no semicolons, two-space indents.
  - Don't run prettier over files.
  - `tsc -b` and `oxlint` must pass. The `only-export-components` warnings in `ui/button.tsx`, `ui/badge.tsx`,
    `demo-ui.tsx` and `confirm.tsx` are known.
  - React Compiler lint rules apply: no setState inside an effect body, no reading refs during render, no
    `Date.now()` in render. Mutate store state through `getState()`/`update()`, not the hook's value.
- **frontend UI:**
  - Build from shadcn/ui components (`src/components/ui/`) and the shared pieces in `src/components/demo-ui.tsx`.
    These include tier badges, platform logos, the sticker patterns (`StickerBand`, `StickerSides`,
    `StickerRow`) and `Clamp`.
  - Confirmations use `confirmAction()` from `src/components/confirm.tsx`, never `window.confirm`.
- **Typography:**
  - Body text is DM Sans.
  - Every title (headings, card and dialog titles) uses the landing headline's style: Helvetica Neue, semibold (600),
    letter spacing −0.055em, line height 0.94, `#343434` (`#e6edf3` in dark mode). Only the size differs. The rule
    is in `src/index.css`.
  - Mark a title `data-plain` to opt out (the confirm dialog does).
- **Layouts must work on phones:**
  - Check new screens at 360–390 px as well as desktop.
  - Give single-column grids `grid-cols-1` and wide content `min-w-0`, so a long code line or input can't widen
    the page.
  - Keep mobile-only styles behind breakpoints (`max-md:`, or `sm:`/`md:` overrides), so desktop is unchanged.
- **Explore:** the map is an ES module (`src/lib/explore-map/scene.js`, three.js 0.128, lazy-loaded), ported from
  the old prototype's `explore-map.js`. The region rows Map is rebuilt in place, because the scene holds a reference to it. Postings
  count toward a district only when their location names it. The "Find a state or district" search must stay usable
  when WebGL fails.
- **Text shown to the user** is written to them in the second person ("you", "your repo"), never "the candidate".
- **Never invent data that looks real:** with no SerpAPI key or quota, show no jobs plus a warning, never fake
  postings. Demo data is labelled as sample data where it's shown.
- **Scraping:** don't scrape LinkedIn, Indeed or JobStreet (blocklist), and don't work around picoCTF/CyLab's bot
  check (retired platform).
- **SerpAPI quota is small** (250 searches a month on the free plan). One Explore market refresh costs 12 searches,
  so ask before triggering `/api/market` or `/api/market/refresh` live.
- **Secrets:** never commit `.env`, `kaggle.json`, provider keys, `access_token` or `*.db`.
- **Branches:** UI work happens on `ui/ux` and reaches `main` through a pull request. Backend-only fixes go on their
  own branch from `main`, so frontend and backend changes stay separable.

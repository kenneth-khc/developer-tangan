# DeveloperTangan web app

The DeveloperTangan site, built with React, [shadcn/ui](https://ui.shadcn.com) and [Magic UI](https://magicui.design).
It runs entirely on dummy data bundled with the app, so no backend or API key is needed.

```bash
cd frontend && npm install && npm run dev      # → http://localhost:5173
```

- **Demo data.** `src/data/demo.json` holds the sample data every page runs on; edit it directly. Types and the
  logic built on it (sample analysis, job reading and ranking, gap-closing plan, evidence strength) are in
  `src/lib/demo.ts`. Platform logos are in `public/assets/platforms/`.
- **State** (`src/lib/store.ts`) is in memory: accounts, the signed-in session, saved analyses,
  journeys, points, tickets and the public event feed. A reload starts over. Secrets added in Analyze stay in the
  tab's memory and are never rendered back.
- **Pages** (hash routes):
  - `#home`: the landing page.
  - `#analyze` (`src/views/Analyze.tsx`): a dock of saved sessions; the scan form (linked accounts, secrets, resume,
    target job, ranked past work to deep-scan); then the gap analysis, gap-closing plan, journeys with simulated
    check-ins (`src/lib/journeys.ts`) and opportunities. **Try an example** signs you in to the demo account.
  - `#explore`: the Malaysia map with Supply/Demand/Gap and the quarterly timeline, a "Find a state or district"
    search above it, and the Demand and Supply evidence below.
  - `#community`: the events and communities directory, all contributor-submitted.
  - `#login`, `#profile`: demo sign-in, linked accounts, your analyses.
  - `#contribute`, `#rewards`: points and levels, events you've sent in (reviews are simulated), and the rewards shop.
  Contribute, Rewards and Profile need you to log in; you return to them afterwards.
- **Demo account**: "Use the demo account" on the login page (Aisyah Rahman) comes with linked accounts, two saved
  analyses and a journey in progress.
- **Live API** in the top bar is off by default. On, the Explore map shows live supply and demand from the backend
  (`GET /api/supply`, `GET /api/market`; market refreshes cost SerpAPI searches), and your own Analyze runs go to
  `POST /api/analyze` with the backend's real progress stages. Its picker then lists your real GitHub repos
  (`GET /api/github/repos`), and the ones you tick are deep-scanned, source and config files included. Try an example and everything else always use demo
  data. Locally, Vite proxies `/api` to `localhost:8000`
  (`cd backend && .venv/bin/uvicorn app.main:app --reload`, see `backend/README.md`).
- **Render deployment:** the root `render.yaml` builds this directory as the `developer-tangan` static site and
  runs the FastAPI service from `backend/` as `developer-tangan-api`. It sets `VITE_API_BASE` and `CORS_ORIGINS`
  to the two default Render URLs, so the frontend calls the backend after the Blueprint deploy completes.
- shadcn/ui components are in `src/components/ui/`; the demo's shared pieces (tier badges, platform logos, sticker
  band) are in `src/components/demo-ui.tsx`.

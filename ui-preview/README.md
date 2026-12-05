# UI preview: shadcn/ui + Magic UI

A design preview of the app (`frontend/index.html`) rebuilt with [shadcn/ui](https://ui.shadcn.com) and
[Magic UI](https://magicui.design): Analyze, Explore and Contribute. The real app in `frontend/` is unchanged and
stays vanilla JS with no build step.

```bash
cd ui-preview && npm install && npm run dev    # → http://localhost:5173
# optional, for real analyses:
cd backend && .venv/bin/uvicorn app.main:app --reload   # see backend/README.md
```

- **Backend optional.** Vite proxies `/api` to `localhost:8000`. If it doesn't answer, the page uses the bundled
  seed data (`src/data/static.json`, a copy of `backend/app/seed/static.json`) and says it's running offline.
  Platform logos are bundled in `public/assets/platforms/`.
- **Render deployment:** the root `render.yaml` builds this directory as the `developer-tangan` static site and
  runs the FastAPI service from `backend/` as `developer-tangan-api`. It sets `VITE_API_BASE` and `CORS_ORIGINS`
  to the two default Render URLs, so the frontend calls the backend after the Blueprint deploy completes.
- **Live API** in the top bar picks where analyses run. It's on by default when the backend answers, remembers your
  choice, and re-checks the backend when switched on. With it on, **Try an example** and **Analyze my fit** call
  the backend (which uses free cloud models; see `backend/DEPLOY.md`). With it off, they run a sample
  analysis in the browser (`src/lib/mock.ts`): it
  picks the seed assessment closest to the target job, keeps evidence only from the platforms you listed, and
  labels the result as sample data. Explore and Contribute don't follow the toggle yet.
- **Explore** (niche demand, events, communities, institutions) and **Contribute** (demo login, contributions and
  validation, rewards) are in-app views (`#explore`, `#contribute`) on seed data. Accounts and contributions last
  for the session; verified contributions appear in Explore and in Analyze's events. The vanilla app's live 3D
  job map isn't included.
- shadcn/ui: Card, Accordion, Tabs, Dialog, Select, Input, Textarea, Badge, Alert, Progress, Button (`src/components/ui/`).
- Magic UI: GlyphMatrix + AnimatedShinyText + BlurFade (hero), ShimmerButton (submit),
  MagicCard + NumberTicker (score, projects, niche demand).
- Analyze is in `src/App.tsx`, the other views are in `src/views/`, and the API client is `src/lib/api.ts`.

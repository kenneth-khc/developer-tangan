// Typed client for the DeveloperTangan backend (same endpoints as frontend/api.js). Vite proxies /api to :8000.

export type Tier = 1 | 2 | 3

export interface Evidence {
  source: string
  label: string
  url: string
  snippet: string
  note: string
  kind: string
}
export interface Skill {
  name: string
  tier: Tier
  requirement: string
  coverage: string
  next_steps: string[]
  evidence: Evidence[]
}
export interface Project {
  title: string
  tags: string[]
  duration: string
  description: string
  steps: string[]
  proof?: string
}
export interface Resource {
  title: string
  type: string
  description: string
  duration: string
}
export interface Job {
  title: string
  company: string
  location: string
  salary: string
  tier: Tier
  description: string
  url: string
  highlights?: { title: string; items: string[] }[]
  schedule?: string
  posted?: string
  via?: string
  remote?: boolean
}
export interface AssessmentResult {
  title: string
  niche: string
  seniority: "entry" | "mid" | "senior"
  skills: Skill[]
  projects: Project[]
  resources: Resource[]
  jobs: Job[]
}
export interface Stage {
  key: string
  label: string
  state: "pending" | "active" | "done" | string
}
export interface AnalysisStatus {
  status: "queued" | "running" | "done" | "error"
  stage: string
  stage_label: string
  stages: Stage[]
  warnings: string[]
  error: string | null
  result: AssessmentResult | null
}
export interface Platform {
  name: string
  host: string
}
export interface RetiredPlatform {
  name: string
  hosts: string[]
  message: string
}
export interface EventItem {
  id: string
  title: string
  niche: string
  type: string
  date: string
  state: string
  price?: string
  description: string
  status: string
  link?: string
}
export interface Niche {
  name: string
  demand: number
  supply: number
}
export interface Community {
  title: string
  niche: string
  platform: string
  location: string
  description: string
}
export interface Contribution {
  id: string
  title: string
  niche: string
  type: string
  date: string
  state: string
  status: "submitted" | "reviewing" | "verified" | "rejected"
  note: string
  link?: string
  notes?: string
}
export interface Institution {
  name: string
  type: string
  state: string
  niches: string[]
}
export interface Reward {
  id: string
  title: string
  partner: string
  cost: number
  type: "voucher" | "badge" | string
}
export interface StaticData {
  platforms: Platform[]
  retired_platforms: RetiredPlatform[]
  states: string[]
  niches: Niche[]
  types: string[]
  sample: { profiles: string; job: string }
  events: EventItem[]
  communities: Community[]
  contributions: Contribution[]
  institutions: Institution[]
  rewards: Reward[]
}

async function json<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.detail || `Request failed (${response.status})`)
  return body as T
}

// Where the backend is. Unset in development: Vite proxies /api to localhost:8000. A separately hosted build
// (e.g. a static site) sets VITE_API_BASE to the backend's URL at build time; the backend allows it via CORS_ORIGINS.
const API_BASE = (import.meta.env.VITE_API_BASE ?? "").replace(/\/+$/, "")

export const api = {
  // A short timeout: when nothing (or another app) answers on :8000 the page falls back to bundled data.
  async getStatic(): Promise<StaticData> {
    const data = await fetch(`${API_BASE}/api/static`, { signal: AbortSignal.timeout(3000) }).then((r) => json<StaticData>(r))
    if (!Array.isArray(data.platforms)) throw new Error("Not the DeveloperTangan backend.")
    return data
  },
  startAnalysis: (form: FormData) =>
    fetch(`${API_BASE}/api/analyze`, { method: "POST", body: form }).then((r) => json<{ id: string }>(r)),
  async pollAnalysis(id: string, onProgress: (status: AnalysisStatus) => void): Promise<AnalysisStatus> {
    for (;;) {
      const status = await fetch(`${API_BASE}/api/analyze/${id}`).then((r) => json<AnalysisStatus>(r))
      onProgress(status)
      if (status.status === "done") return status
      if (status.status === "error") throw new Error(status.error || "The analysis failed.")
      await new Promise((resolve) => setTimeout(resolve, 1500))
    }
  },
}

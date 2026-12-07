// Typed client for the DeveloperTangan backend (same endpoints as the old prototype's api.js). Vite proxies /api to :8000.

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

/** One of your public GitHub repos (GET /api/github/repos), for the deep-scan picker. */
export interface GitHubRepo {
  name: string
  description: string
  language: string
  stars: number
  fork: boolean
  pushed_at: string
  topics: string[]
  url: string
}

/** A live posting behind the Explore map (GET /api/market): a Posting plus where it was placed. */
export interface MarketPosting extends Omit<Job, "tier"> {
  key: string
  /** Seeded niche name, or null when it couldn't be classified. */
  niche: string | null
  /** State parsed from the location; null when it only says "Malaysia" or is remote. */
  state: string | null
  source: "map" | "analysis"
}
export interface MarketStatus {
  status: "ready" | "refreshing" | "empty" | "disabled"
  message: string | null
  refreshed_at: number | null
  refresh_days: number
  searches_used: number
  warnings: string[]
  niches: string[]
  postings: MarketPosting[]
}

/** GitHub developer counts per state: `niches` is null for a niche with no language signal (Cybersecurity). */
export interface GitHubSupply {
  states: Record<string, { total: number; niches: Record<string, number | null> }>
  malaysia: number | null
  niche_languages: Record<string, string[] | null>
  terms: Record<string, string[]>
  queries: number
  complete: boolean
  token: boolean
  error: string | null
}
/** OpenDOSM workforce (persons), the last 12 quarters per state, districts for the latest year, national ICT. */
export interface Workforce {
  quarters: string[]
  states: Record<string, (number | null)[]>
  national: (number | null)[]
  district_year: number | null
  districts: { state: string; district: string; employed: number }[]
  ict: { month: string | null; info_comm_employees: number | null; formal_employees: number | null }
  sources: string[]
}
export interface SupplyStatus {
  status: "ready" | "refreshing" | "empty"
  message: string | null
  refreshed_at: number | null
  refresh_days: number
  progress: { done: number; total: number } | null
  warnings: string[]
  niche_languages: Record<string, string[] | null>
  github: GitHubSupply | null
  workforce: Workforce | null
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
  getMarket: () => fetch(`${API_BASE}/api/market`).then((r) => json<MarketStatus>(r)),
  /** Forces a refresh (12 SerpAPI searches); the backend allows one an hour and answers 429 otherwise. */
  refreshMarket: () => fetch(`${API_BASE}/api/market/refresh`, { method: "POST" }).then((r) => json<unknown>(r)),
  getSupply: () => fetch(`${API_BASE}/api/supply`).then((r) => json<SupplyStatus>(r)),
  /** GitHub search is paced (10-30 queries/min), so a refresh runs for minutes; at most one an hour. */
  refreshSupply: () => fetch(`${API_BASE}/api/supply/refresh`, { method: "POST" }).then((r) => json<unknown>(r)),
  /** Your public GitHub repos; `scan_limit` is the most one deep scan reads code from. */
  getGitHubRepos: (user: string) =>
    fetch(`${API_BASE}/api/github/repos?user=${encodeURIComponent(user)}`).then((r) => json<{ repos: GitHubRepo[]; scan_limit: number }>(r)),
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

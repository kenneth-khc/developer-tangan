// The demo's data and logic, ported from the old prototype (data.js + the non-DOM parts of app.js). Everything runs in the
// browser on src/data/demo.json, which you edit directly.
import raw from "@/data/demo.json"
import type { AssessmentResult, Community, EventItem, Institution, Job, Niche, Resource, Tier } from "@/lib/api"

// ---- Types (the shape of src/data/demo.json) ---------------------------------------------------------------------

export type CheckKind = "static" | "runtime" | "result"
export type Criterion = { text: string; check: CheckKind }
export interface StaticCell {
  file: string
  code: string
  reasoning: string
}
export interface DemoPlatform {
  name: string
  host: string
  icon?: string
  profile: string
  practical: boolean
  mode: "build" | "competition" | "record" | "artifact"
  evidence: string
}
export interface DemoEvidence {
  source: string
  label: string
  url: string
  snippet: string
  note: string
  kind?: string
  static?: StaticCell | StaticCell[]
}
export interface DemoSkill {
  name: string
  tier: Tier
  requirement: string
  coverage: string
  evidence: DemoEvidence[]
  next_steps?: string[]
}
export interface DemoProject {
  title: string
  tags: string[]
  impact: Record<string, number>
  duration: string
  description: string
  steps: string[]
  proof: string
  diff: string
  criteria: Criterion[]
}
export interface DemoCompetition {
  platform: string
  title: string
  impact: Record<string, number>
  description: string
  duration: string
  difficulty: string
  score: { target: number; top: number } | null
  tags: string[]
  criteria: Criterion[]
}
export interface DemoAssessment {
  title: string
  niche: string
  skills: DemoSkill[]
  projects: DemoProject[]
  competitions: DemoCompetition[]
  resources: Resource[]
  jobs: Job[]
}
export interface LinkedProject {
  name: string
  description: string
  language: string
  stars: number
  pinned: boolean
  commits?: number
  fork?: boolean
}
export interface Reward {
  id: string
  title: string
  organizer: string
  date: string
  state: string
  cost: number
  icon: string
  hue: number
  featured?: boolean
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
export interface DemoData {
  platforms: DemoPlatform[]
  retired_platforms: { name: string; hosts: string[]; message: string }[]
  states: string[]
  niches: Niche[]
  types: string[]
  sample: { profiles: string; job: string }
  linked_projects: Record<string, LinkedProject[]>
  oauth_platforms: string[]
  assessments: Record<string, DemoAssessment>
  static_extra: Record<string, StaticCell[]>
  communities: Community[]
  events: EventItem[]
  contributions: Contribution[]
  institutions: Institution[]
  rewards: Reward[]
}

export const MOCK = raw as unknown as DemoData

// ---- Small helpers ---------------------------------------------------------------------------------------------

export const onHost = (hostname: string, host: string) => hostname === host || hostname.endsWith(`.${host}`)
export const initials = (name: string) =>
  String(name).split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join("") || "?"
export const platformNamed = (name: string) => MOCK.platforms.find((platform) => platform.name === name)
export const isOAuth = (name: string) => MOCK.oauth_platforms.includes(name)
export const slug = (text: string) => String(text || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
export const firstSentence = (text: string) => (String(text || "").match(/^[^.!?]+[.!?]?/) || [""])[0].trim()
export const dateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-MY", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })

export function timeAgo(iso: string) {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 1440) return `${Math.round(minutes / 60)} h ago`
  const days = Math.round(minutes / 1440)
  return days === 1 ? "yesterday" : `${days} days ago`
}

export function profileUrl(value: string): URL | null {
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`)
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return null
    return url
  } catch {
    return null
  }
}
export function recognizeProfile(value: string) {
  const url = profileUrl(value)
  return url ? MOCK.platforms.find((platform) => onHost(url.hostname, platform.host)) ?? null : null
}

const HANDLE_PREFIXES = new Set(["u", "user", "users", "profile", "team", "code", "spaces", "datasets", "models"])
export function profileHandle(url: URL, platform: DemoPlatform) {
  if (platform.name === "itch.io") {
    const sub = url.hostname.split(".")[0].toLowerCase()
    return sub === "itch" || sub === "www" ? "" : sub
  }
  const parts = url.pathname.split("/").filter(Boolean)
  while (parts.length > 1 && HANDLE_PREFIXES.has(parts[0].toLowerCase())) parts.shift()
  return (parts[0] || "").replace(/^@/, "").toLowerCase()
}
export const linkedProfileUrl = (platform: DemoPlatform, handle: string) => platform.profile.replace("{handle}", handle)

// ---- Tiers -----------------------------------------------------------------------------------------------------

export const TIER_LABELS: Record<Tier, { label: string; short: string }> = {
  3: { label: "Strong evidence", short: "Strong" },
  2: { label: "Partial evidence", short: "Partial" },
  1: { label: "Evidence gap", short: "Gaps" },
}
export const TIER_WORDS: Record<Tier, string> = { 1: "Gap", 2: "Partial", 3: "Strong" }
export const JOB_TIERS: Record<Tier, string> = { 3: "Ready to apply", 2: "Nearly ready", 1: "Stretch role" }
export const SENIORITY = {
  entry: { label: "Entry-level role", note: "Close the gaps to move every requirement up a tier." },
  mid: { label: "Mid-level role", note: "Mid-level roles expect real, non-trivial use beyond tutorials." },
  senior: { label: "Senior / specialized role", note: "Senior roles expect production depth and ownership." },
}
export const overallOf = (tiers: number[]): Tier => {
  const total = tiers.reduce((sum, tier) => sum + tier, 0)
  return total >= tiers.length * 2.5 ? 3 : total >= tiers.length * 1.5 ? 2 : 1
}

// ---- Sample analysis -------------------------------------------------------------------------------------------
// Mirrors the flow: deep-scan the work you chose, then run the gap analysis.

export const ANALYSIS_STAGES: [string, string][] = [
  ["scan", "Deep-scanning the work you chose…"],
  ["understand", "Reading the target job…"],
  ["index", "Indexing your evidence…"],
  ["assess", "Checking evidence against each requirement…"],
  ["gaps", "Running the gap analysis…"],
  ["plan", "Matching gap-closing items to your platforms…"],
  ["jobs", "Finding jobs that fit you today…"],
]
const ANALYSIS_TOPICS: [string, RegExp][] = [
  ["ml", /\b(machine learning|ml|ai|data|models?|pandas|python|pytorch|tensorflow|scikit|llms?|nlp)\b/gi],
  ["web", /\b(front[- ]?end|react|vue|angular|css|html|ui|ux|accessib\w*|javascript|typescript|next\.?js)\b/gi],
  ["backend", /\b(back[- ]?end|apis?|rest|node(\.js)?|express|sql|postgres\w*|databases?|microservices?|auth\w*)\b/gi],
  ["security", /\b(security|cyber\w*|soc|siem|incidents?|threats?|pen(etration)?[- ]?test\w*|ctfs?|forensics?|vulnerabilit\w*)\b/gi],
]
const SAMPLE_HANDLE = /\/(aisyah-dev|aisyahr|aisyah)(?=\/|$)/
const EVIDENCE_SOURCE_KINDS: Record<string, string> = { GitHub: "repo", GitLab: "repo", Kaggle: "notebook" }
export const EVIDENCE_KINDS: Record<string, string> = { code: "Code", config: "Config", repo: "README", profile: "Profile", notebook: "Notebook", resume: "Resume" }
export const CODE_KINDS = new Set(["code", "config"])
export const BUILD_PLATFORMS = ["GitHub", "GitLab"]
export const COMPETITION_PLATFORMS = ["Kaggle", "CTFtime"]

export function pickAssessment(job: string, platforms: string[]) {
  const scores = ANALYSIS_TOPICS.map(([key, pattern]): [string, number] => [key, job.match(pattern)?.length ?? 0])
  if (platforms.includes("CTFtime")) scores.find(([key]) => key === "security")![1] += 2
  const [best] = scores.reduce((top, entry) => (entry[1] > top[1] ? entry : top))
  return MOCK.assessments[best] || MOCK.assessments.ml
}

export function roleTitle(job: string, fallback: string) {
  const first = job.trim().split("\n")[0].trim()
  if (!first || /^https?:\/\//i.test(first)) return fallback
  const title = first.split(/\s+[—–|-]\s+/)[0].replace(/^(role|position|title):\s*/i, "").trim()
  return title.length >= 3 && title.length <= 80 ? title : fallback
}

export function seniorityOf(job: string): "entry" | "mid" | "senior" {
  if (/\b(senior|lead|principal|staff|head of)\b/i.test(job)) return "senior"
  if (/\b(mid[- ]?level|intermediate|[3-5]\+?\s*years)\b/i.test(job)) return "mid"
  return "entry"
}

export type ResultSkill = Omit<DemoSkill, "evidence" | "next_steps"> & { evidence: DemoEvidence[]; next_steps: string[] }
export interface DemoResult extends Omit<DemoAssessment, "skills"> {
  seniority: "entry" | "mid" | "senior"
  skills: ResultSkill[]
}
export interface AnalysisInput {
  profiles: string
  job: string
  resume?: { name: string } | null
  location: string
  projects: string[] | null
  example?: boolean
}

// Same shape as the backend's AssessmentResult, plus the plan's competitions.
export function buildSampleResult({ profiles, job, resume, projects = null }: Pick<AnalysisInput, "profiles" | "job" | "resume" | "projects">) {
  const urls = profiles.split("\n").map((line) => line.trim()).filter(Boolean).map(profileUrl).filter((url): url is URL => !!url)
  const profileFor = new Map<string, URL>()
  for (const url of urls) {
    const platform = MOCK.platforms.find((item) => onHost(url.hostname, item.host))
    if (platform && !profileFor.has(platform.name)) profileFor.set(platform.name, url)
  }
  const warnings = MOCK.retired_platforms
    .filter((platform) => urls.some((url) => platform.hosts.some((host) => onHost(url.hostname, host))))
    .map((platform) => platform.message)
  if (resume) warnings.push(`Sample mode doesn't read resumes, so ${resume.name} wasn't used as evidence.`)

  const template = pickAssessment(job, [...profileFor.keys()])
  const skills: ResultSkill[] = template.skills.map((skill) => {
    const evidence = skill.evidence.flatMap((item) => {
      const profile = profileFor.get(item.source)
      if (!profile) return []
      // Only the projects you chose to evaluate count (labels start with the repo or notebook name).
      if (projects && MOCK.linked_projects[item.source] && !projects.includes(`${item.source}:${item.label.split(/[/ ]/)[0]}`)) return []
      const handle = profile.pathname.split("/").filter(Boolean).at(-1)
      const url = handle && SAMPLE_HANDLE.test(item.url) ? item.url.replace(SAMPLE_HANDLE, `/${handle}`) : profile.href
      return [{ ...item, url, kind: item.kind || EVIDENCE_SOURCE_KINDS[item.source] || "profile" }]
    })
    const missing = skill.evidence.length - evidence.length
    const tier = Math.max(1, skill.tier - missing) as Tier
    const coverage = !missing ? skill.coverage : evidence.length ? `${evidence.length} of ${skill.evidence.length} sources found in your profiles` : "No matching evidence"
    return { ...skill, tier, coverage, evidence, next_steps: skill.next_steps || [] }
  })
  const result: DemoResult = {
    ...template,
    title: roleTitle(job, template.title),
    seniority: seniorityOf(job),
    skills,
    jobs: template.jobs.map((item) => ({ ...item, url: "", via: "Sample listing" })),
  }
  return { result, warnings }
}

/** The backend's result (POST /api/analyze) in the shape Analyze renders. The backend has no competitions and no
    acceptance criteria, so a project's steps become its journey's criteria (checked like the sample's static checks). */
export function fromLiveResult(live: AssessmentResult): DemoResult {
  return {
    ...live,
    skills: live.skills.map((skill) => ({ ...skill, next_steps: skill.next_steps || [] })),
    projects: live.projects.map((project) => ({
      ...project,
      proof: project.proof || "",
      impact: {},
      diff: "",
      criteria: project.steps.map((text): Criterion => ({ text, check: "static" })),
    })),
    competitions: [],
  }
}

// ---- Evidence --------------------------------------------------------------------------------------------------

export function staticCells(item: DemoEvidence): StaticCell[] {
  const own = Array.isArray(item.static) ? item.static : item.static ? [item.static] : []
  return [...own, ...(MOCK.static_extra?.[item.label] || [])]
}
const linkedProject = (source: string, label: string) =>
  (MOCK.linked_projects[source] || []).find((item) => item.name === String(label).split(/[/ ]/)[0])

export type Strength = "direct" | "medium" | "thin"
export const STRENGTH_LABELS: Record<Strength, string> = { direct: "Direct evidence", medium: "Medium evidence", thin: "Thin evidence" }
// Evidence strength is a function, not a platform lookup: verifiability × completeness × originality.
export function evidenceStrength(item: DemoEvidence) {
  const claim = !staticCells(item).length && ["resume", "profile", "repo"].includes(item.kind || "")
  const project = BUILD_PLATFORMS.includes(item.source) ? linkedProject(item.source, item.label) : null
  const fork = Boolean(project?.fork)
  const complete = !/\b(but|no|not|only|missing|lacks?)\b/i.test(item.note || "")
  const factors: ["ok" | "warn" | "bad", string][] = [claim ? ["warn", "Self-described"] : ["ok", "Verified author"], complete ? ["ok", "Complete"] : ["warn", "Partly shown"]]
  if (project) factors.push(fork ? ["bad", "Fork"] : ["ok", "Not a fork"])
  const level: Strength = claim || fork ? "thin" : complete ? "direct" : "medium"
  return { level, factors }
}

// ---- Acceptance criteria ---------------------------------------------------------------------------------------
// How each criterion is checked. The MVP check-in is static; runtime checks need the one-shot isolated VM, which is
// Phase 2, so this demo marks them as simulated.

export const CHECK_TYPES: Record<CheckKind, { label: string; title: string }> = {
  static: { label: "Static", title: "Read from your repository without running any code" },
  runtime: { label: "Runtime · VM", title: "Runs in a one-shot isolated VM. Phase 2: simulated in this demo" },
  result: { label: "Result", title: "Read back from your bound account, never self-reported" },
}
export function criteriaSummary(criteria: Criterion[]) {
  const count = (check: CheckKind) => criteria.filter((criterion) => criterion.check === check).length
  return ([["static", "static"], ["runtime", "runtime (Phase 2)"], ["result", "result"]] as [CheckKind, string][])
    .map(([check, label]) => (count(check) ? `${count(check)} ${label}` : ""))
    .filter(Boolean)
    .join(" · ")
}

export function checkinFailureReason(criterion: Criterion) {
  const text = criterion.text.toLowerCase()
  if (criterion.check === "result") {
    if (/score/.test(text)) return "stored score is below the target"
    if (/challenge/.test(text)) return "no solved challenge found for your team"
    if (/team appears/.test(text)) return "team result not found in the event results"
    return "the result could not be read from your bound account"
  }
  if (criterion.check === "runtime") {
    if (/image builds|compose up/.test(text)) return "VM: image build failed"
    if (/\/health|\/predict/.test(text)) return "VM: request returned HTTP 404"
    if (/horizontal scroll/.test(text)) return "VM: layout overflows at 360 px"
    if (/axe-core/.test(text)) return "VM: 2 critical accessibility issues found"
    if (/test|suite|ci run/.test(text)) return "VM: test command exited with code 1"
    return "VM: the check did not pass"
  }
  if (/dockerfile|compose file/.test(text)) return "file not found in the repository"
  if (/routes?\b/.test(text)) return "route not declared in the app"
  if (/ci workflow/.test(text)) return "no CI workflow file found"
  if (/write-up/.test(text)) return "required section not found in the write-up"
  if (/readme|section|docs\//.test(text)) return "required section not found"
  if (/test/.test(text)) return "no matching test found"
  return "not found by static analysis"
}

// ---- Target jobs → requirements → your work ranked by fit ------------------------------------------------------

export const MAX_JOBS = 5
const STOPWORDS = new Set(
  "a an and are as at be but by can for from has have in into is it its of on or our the this to use using we will with you your able about across all also any build building candidate experience good knowledge skills strong team understanding work working job role junior senior intern internship requirements required preferred responsibilities plus years year".split(" "),
)
export function termsOf(text: string) {
  return new Set(
    String(text).toLowerCase().split(/[^a-z0-9+#.]+/).map((word) => word.replace(/^\.+|\.+$/g, ""))
      .filter((word) => word.length > 1 && !STOPWORDS.has(word))
      .map((word) => (word.length > 4 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word)),
  )
}
// Separate postings are split on a line of "---"; text made only of links is one job per link.
export function splitJobs(text: string) {
  return text.split(/^\s*-{3,}\s*$/m).map((block) => block.trim()).filter(Boolean).flatMap((block) => {
    const lines = block.split("\n").map((line) => line.trim()).filter(Boolean)
    return lines.every((line) => /^https?:\/\/\S+$/i.test(line)) ? lines : [block]
  }).slice(0, MAX_JOBS)
}
function jobLabel(job: string, fallback: string) {
  if (/^https?:\/\//i.test(job)) {
    const url = profileUrl(job)
    return url ? `${fallback} · ${url.hostname.replace(/^www\./, "")}` : fallback
  }
  return roleTitle(job, fallback)
}

export interface Requirement {
  name: string
  requirement: string
  jobs: Set<number>
  evidence: DemoEvidence[]
  terms: Set<string>
}
export interface JobAnalysis {
  text: string
  jobs: { title: string; template: DemoAssessment; terms: Set<string> }[]
  requirements: Requirement[]
}
// Sample mode: requirements come from the demo assessment that best fits each job.
export function readJobRequirements(text: string, platforms: string[]): JobAnalysis {
  const jobs = splitJobs(text).map((job) => {
    const template = pickAssessment(job, platforms)
    return { title: jobLabel(job, template.title), template, terms: termsOf(job) }
  })
  const byName = new Map<string, Requirement>()
  jobs.forEach((job, index) => {
    for (const skill of job.template.skills) {
      const entry = byName.get(skill.name) || { name: skill.name, requirement: skill.requirement, jobs: new Set<number>(), evidence: [], terms: termsOf(`${skill.name} ${skill.requirement}`) }
      entry.jobs.add(index)
      entry.evidence.push(...skill.evidence)
      byName.set(skill.name, entry)
    }
  })
  return { text, jobs, requirements: [...byName.values()].sort((a, b) => b.jobs.size - a.jobs.size) }
}

// Words that describe the same work as a requirement's wording without sharing a word with it, so word overlap alone
// misses them: a Kaggle notebook is Python, a regression or classification baseline is model evaluation, feature
// engineering and EDA are data preparation. Each maps to one specific word (never broad ones like "data" or
// "model", which would tie a notebook to deployment or SQL). Only ever adds terms, so it can widen "Related" but never narrow it.
const EQUIVALENTS: Record<string, string[]> = {
  notebook: ["python"],
  jupyter: ["python"],
  baseline: ["evaluate"],
  regression: ["evaluate"],
  classification: ["evaluate"],
  classifier: ["evaluate"],
  feature: ["prepare"],
  eda: ["prepare"],
  wrangling: ["prepare"],
}
function withEquivalents(terms: Set<string>) {
  for (const term of [...terms]) for (const extra of EQUIVALENTS[term] ?? []) terms.add(extra)
  return terms
}

// Each requirement a project shows counts, weighted by how many jobs ask for it: already cited as evidence is a full
// match, sharing the requirement's terms is half.
export function scoreProject(analysis: JobAnalysis, platformName: string, item: LinkedProject) {
  const projectTerms = withEquivalents(termsOf(`${item.name.replace(/[-_]/g, " ")} ${item.description} ${item.language}`))
  const total = analysis.requirements.reduce((sum, req) => sum + req.jobs.size, 0) || 1
  const covers: string[] = []
  const related: string[] = []
  let points = 0
  for (const req of analysis.requirements) {
    const cited = req.evidence.some((evidence) => evidence.source === platformName && evidence.label.split(/[/ ]/)[0] === item.name)
    const shared = [...req.terms].some((term) => projectTerms.has(term))
    const weight = cited ? 1 : shared ? 0.5 : 0
    if (!weight) continue
    points += weight * req.jobs.size
    ;(cited ? covers : related).push(req.name)
  }
  const jobTerms = new Set(analysis.jobs.flatMap((job) => [...job.terms]))
  const mentions = [...projectTerms].filter((term) => jobTerms.has(term)).length
  const score = Math.min(100, Math.round((points / total) * 100) + Math.min(mentions, 3) * 3)
  return { score, covers, related }
}

export function suitability(score: number) {
  if (score >= 35) return { key: "strong", label: "Strong match" } as const
  if (score >= 15) return { key: "some", label: "Some match" } as const
  if (score > 0) return { key: "weak", label: "Weak match" } as const
  return { key: "none", label: "No match" } as const
}

// ---- Gap-closing plan: suggestions shaped by what your bound platforms can verify --------------------------------
// GitHub/GitLab → a build-based journey; Kaggle/CTFtime → a competition whose result can be read back.

export interface PlanItem {
  key: string
  kind: "build" | "competition"
  kindLabel: string
  platform: string
  title: string
  description: string
  duration: string
  difficulty?: string
  score?: { target: number; top: number } | null
  tags: string[]
  skills: string[]
  criteria: Criterion[]
  impact: Record<string, number>
  proof: string
  diff: string
}
export const impactOf = (item: { impact?: Record<string, number> }, name: string) => item.impact?.[name] ?? 1
const itemGain = (item: PlanItem) => item.skills.reduce((sum, name) => sum + impactOf(item, name), 0)

export function buildPlan(result: DemoResult, bound: Set<string>) {
  const gaps = result.skills.filter((skill) => skill.tier < 3)
  const gapNames = new Set(gaps.map((skill) => skill.name))
  const buildPlatform = BUILD_PLATFORMS.find((name) => bound.has(name))
  const items: PlanItem[] = []
  for (const project of result.projects || []) {
    const skills = (project.tags || []).filter((tag) => gapNames.has(tag))
    if (!skills.length || !buildPlatform) continue
    items.push({ key: `build:${project.title}`, kind: "build", kindLabel: "Build-based journey", platform: buildPlatform, title: project.title, description: project.description, duration: project.duration, tags: project.tags || [], skills, criteria: project.criteria || [], impact: project.impact || {}, proof: project.proof || "", diff: project.diff || "" })
  }
  for (const competition of result.competitions || []) {
    if (!bound.has(competition.platform)) continue
    const skills = (competition.tags || []).filter((tag) => gapNames.has(tag))
    if (!skills.length) continue
    items.push({ key: `competition:${competition.title}`, kind: "competition", kindLabel: "Competition", platform: competition.platform, title: competition.title, description: competition.description, duration: competition.duration, difficulty: competition.difficulty || "", score: competition.score || null, tags: competition.tags || [], skills, criteria: competition.criteria || [], impact: competition.impact || {}, proof: "", diff: "" })
  }
  items.sort((a, b) => itemGain(b) - itemGain(a) || a.title.localeCompare(b.title))
  return {
    items,
    gaps,
    hasBuild: Boolean(buildPlatform),
    hasCompetition: COMPETITION_PLATFORMS.some((name) => bound.has(name)),
    buildData: (result.projects || []).some((project) => (project.tags || []).some((tag) => gapNames.has(tag))),
    competitionData: (result.competitions || []).some((competition) => (competition.tags || []).some((tag) => gapNames.has(tag))),
  }
}

// ---- Contributor levels ----------------------------------------------------------------------------------------

export const CONTRIBUTOR_LEVELS = [
  { min: 0, name: "Newcomer" },
  { min: 1, name: "Event Scout" },
  { min: 3, name: "Community Reporter" },
  { min: 6, name: "Community Builder" },
  { min: 10, name: "Community Champion" },
]
export const POINTS_PER_EVENT = 50

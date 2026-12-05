// Offline stand-ins for the backend: the seeded static data (job-fit-backend/app/seed/static.json) and a browser-side
// analysis that adapts one of the seed's canned assessments to the user's input.
import seed from "@/data/static.json"
import type { AnalysisStatus, AssessmentResult, Evidence, Platform, Skill, StaticData, Tier } from "@/lib/api"

type SeedSkill = Omit<Skill, "next_steps" | "evidence"> & { evidence: Omit<Evidence, "kind">[] }
type SeedAssessment = Omit<AssessmentResult, "seniority" | "skills"> & { skills: SeedSkill[] }
const SEED = seed as unknown as Omit<StaticData, "retired_platforms"> & { assessments: Record<string, SeedAssessment> }

// Mirrors RETIRED_PLATFORMS in job-fit-backend/app/scrapers/registry.py.
const RETIRED_PLATFORMS: StaticData["retired_platforms"] = [
  {
    name: "picoCTF",
    hosts: ["picoctf.org", "picoctf.com", "cylabacademy.org"],
    message:
      "picoCTF moved to CyLab Security Academy, which blocks automated readers, so it can't be read. " +
      "Add your picoCTF results to your resume, or link your CTFtime team instead.",
  },
]

export const MOCK_STATIC: StaticData = {
  platforms: SEED.platforms,
  retired_platforms: RETIRED_PLATFORMS,
  states: SEED.states,
  niches: SEED.niches,
  types: SEED.types,
  sample: SEED.sample,
  events: SEED.events,
  communities: SEED.communities,
  contributions: SEED.contributions,
  institutions: SEED.institutions,
  rewards: SEED.rewards,
}

// Mirrors STAGES in job-fit-backend/app/pipeline/pipeline.py.
const STAGES: [string, string][] = [
  ["scrape", "Fetching your public profiles…"],
  ["understand", "Reading the job requirements…"],
  ["index", "Indexing your evidence…"],
  ["assess", "Matching evidence to each requirement…"],
  ["projects", "Designing projects for your gaps…"],
  ["resources", "Picking learning resources…"],
  ["jobs", "Finding jobs that fit you today…"],
]

const TOPICS: [string, RegExp][] = [
  ["ml", /\b(machine learning|ml|ai|data|models?|pandas|python|pytorch|tensorflow|scikit|llms?|nlp)\b/gi],
  ["web", /\b(front[- ]?end|react|vue|angular|css|html|ui|ux|accessib\w*|javascript|typescript|next\.?js)\b/gi],
  ["backend", /\b(back[- ]?end|apis?|rest|node(\.js)?|express|sql|postgres\w*|databases?|microservices?|auth\w*)\b/gi],
  ["security", /\b(security|cyber\w*|soc|siem|incidents?|threats?|pen(etration)?[- ]?test\w*|ctfs?|forensics?|vulnerabilit\w*)\b/gi],
]
const SAMPLE_HANDLE = /\/(aisyah-dev|aisyahr|aisyah)(?=\/|$)/

export interface MockInput {
  profiles: string
  job: string
  resume?: File | null
}

function urlOf(line: string): URL | null {
  try {
    return new URL(/^[a-z][a-z\d+.-]*:/i.test(line) ? line : `https://${line}`)
  } catch {
    return null
  }
}
const onHost = (hostname: string, host: string) => hostname === host || hostname.endsWith(`.${host}`)

function pickTemplate(job: string, platforms: string[]): SeedAssessment {
  const scores = TOPICS.map(([key, pattern]) => [key, job.match(pattern)?.length ?? 0] as [string, number])
  if (platforms.includes("CTFtime")) scores.find(([key]) => key === "security")![1] += 2
  const [best] = scores.reduce((top, entry) => (entry[1] > top[1] ? entry : top))
  return SEED.assessments[best] ?? SEED.assessments.ml
}

function roleTitle(job: string, fallback: string): string {
  const first = job.trim().split("\n")[0].trim()
  if (!first || /^https?:\/\//i.test(first)) return fallback
  const title = first.split(/\s+[—–|-]\s+/)[0].replace(/^(role|position|title):\s*/i, "").trim()
  return title.length >= 3 && title.length <= 80 ? title : fallback
}

function seniorityOf(job: string): AssessmentResult["seniority"] {
  if (/\b(senior|lead|principal|staff|head of)\b/i.test(job)) return "senior"
  if (/\b(mid[- ]?level|intermediate|[3-5]\+?\s*years)\b/i.test(job)) return "mid"
  return "entry"
}

const KINDS: Record<string, string> = { GitHub: "repo", GitLab: "repo", Kaggle: "notebook" }
const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)

function nextSteps(tier: Tier, requirement: string): string[] {
  if (tier === 3) return ["To go further: add measurable results (tests, benchmarks or metrics) that show depth."]
  if (tier === 2) return [`Close the gap: extend your existing work so it fully shows you can ${lowerFirst(requirement)}.`]
  return [
    `Build evidence: ship a small public project where you ${lowerFirst(requirement)}.`,
    "Document it: a README that explains the approach and how to run it.",
  ]
}

export function buildMockResult(input: MockInput, platforms: Platform[]): { result: AssessmentResult; warnings: string[] } {
  const urls = input.profiles.split("\n").map((line) => line.trim()).filter(Boolean).map(urlOf).filter((u): u is URL => !!u)
  const profileFor = new Map<string, URL>()
  for (const url of urls) {
    const platform = platforms.find((p) => onHost(url.hostname, p.host))
    if (platform && !profileFor.has(platform.name)) profileFor.set(platform.name, url)
  }
  const warnings = RETIRED_PLATFORMS.filter((p) => urls.some((u) => p.hosts.some((h) => onHost(u.hostname, h)))).map((p) => p.message)
  if (input.resume) warnings.push(`Sample mode doesn't read resumes, so ${input.resume.name} wasn't used as evidence.`)

  const template = pickTemplate(input.job, [...profileFor.keys()])
  const skills: Skill[] = template.skills.map((skill) => {
    const evidence = skill.evidence.flatMap((item): Evidence[] => {
      const profile = profileFor.get(item.source)
      if (!profile) return []
      const handle = profile.pathname.split("/").filter(Boolean).at(-1)
      const url = handle && SAMPLE_HANDLE.test(item.url) ? item.url.replace(SAMPLE_HANDLE, `/${handle}`) : profile.href
      return [{ ...item, url, kind: KINDS[item.source] ?? "profile" }]
    })
    const missing = skill.evidence.length - evidence.length
    const tier = Math.max(1, skill.tier - missing) as Tier
    const coverage = !missing ? skill.coverage : evidence.length ? `${evidence.length} of ${skill.evidence.length} sources found in your profiles` : "No matching evidence"
    return { ...skill, tier, coverage, evidence, next_steps: nextSteps(tier, skill.requirement) }
  })

  return {
    warnings,
    result: {
      ...template,
      title: roleTitle(input.job, template.title),
      seniority: seniorityOf(input.job),
      skills,
      jobs: template.jobs.map((job) => ({ ...job, url: "", via: "Sample listing" })),
    },
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export async function runMockAnalysis(
  input: MockInput,
  platforms: Platform[],
  onProgress: (status: AnalysisStatus) => void,
): Promise<AnalysisStatus> {
  const status = (current: number, done: boolean): AnalysisStatus => ({
    status: done ? "done" : "running",
    stage: done ? "" : STAGES[current][0],
    stage_label: done ? "" : STAGES[current][1],
    stages: STAGES.map(([key, label], i) => ({ key, label, state: done || i < current ? "done" : i === current ? "running" : "pending" })),
    warnings: [],
    error: null,
    result: null,
  })
  for (let i = 0; i < STAGES.length; i++) {
    onProgress(status(i, false))
    await sleep(350 + Math.random() * 300)
  }
  const { result, warnings } = buildMockResult(input, platforms)
  const finished = { ...status(STAGES.length, true), warnings, result }
  onProgress(finished)
  return finished
}

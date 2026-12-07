// Analyze (the old prototype's #analyze): a dock of saved sessions beside the scan form. You pick linked accounts to scan, add
// a target job, rank your past work against it and choose what to deep-scan. The result is a gap analysis, a
// gap-closing plan (journeys you can start and check in on) and opportunities. Everything runs on demo data.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react"
import { Check, ChevronDown, ChevronRight, Clock, FileText, Info, Loader2, Plus, Sparkles, TriangleAlert, Upload, X } from "lucide-react"

import { api, type GitHubRepo, type Tier } from "@/lib/api"
import {
  ANALYSIS_STAGES, CHECK_TYPES, CODE_KINDS, EVIDENCE_KINDS, JOB_TIERS, MOCK, SENIORITY, STRENGTH_LABELS, TIER_LABELS, TIER_WORDS,
  buildPlan, buildSampleResult, criteriaSummary, fromLiveResult, dateTime, evidenceStrength, firstSentence, impactOf, initials, linkedProfileUrl, overallOf,
  readJobRequirements, scoreProject, staticCells, suitability, timeAgo,
  type Criterion, type DemoEvidence, type DemoResult, type JobAnalysis, type LinkedProject, type PlanItem, type DemoPlatform,
} from "@/lib/demo"
import {
  cancelJourney, downloadProvisioningScript, effectiveTier, integrityChecks, journeyForSkill, journeyGains, journeyProgress, runCheckIn,
  sessionJourneys, setJourneyRepo, startJourney,
} from "@/lib/journeys"
import {
  DEMO_EMAIL, DEMO_NAME, getState, login, nextSessionId, requireLogin, secretVault, toast, update, useStore,
  type Account, type Journey, type SavedAnalysis,
} from "@/lib/store"
import { cn } from "@/lib/utils"
import { Avatar, Chip, Clamp, Eyebrow, NextStep, PlatformLogo, StickerSides, TIER_STYLES, TierBadge, TierRing } from "@/components/demo-ui"
import { JobCard } from "@/components/job"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { confirmAction } from "@/components/confirm"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Progress } from "@/components/ui/progress"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { BlurFade } from "@/components/ui/blur-fade"
import { MagicCard } from "@/components/ui/magic-card"
import { NumberTicker } from "@/components/ui/number-ticker"
import { ShimmerButton } from "@/components/ui/shimmer-button"

const RESUME_MAX_BYTES = 5 * 1024 * 1024
const SECRET_NAME_RE = /^[A-Z_][A-Z0-9_]{0,63}$/
const MAX_SECRETS = 20
const MAX_SECRET_LENGTH = 4096
const PLATFORM_TOKENS: Record<string, string> = { GitHub: "GITHUB_TOKEN", GitLab: "GITLAB_TOKEN", Kaggle: "KAGGLE_API_TOKEN" }
const SECRET_SAFETY =
  "Kept in this tab's memory only: never saved to your account or this browser, never shown to the AI model or written to a log, and gone when you reload or log out. Only the sandbox receives it, as an environment variable, and the sandbox is destroyed after the run. Use a read-only token with the least access you can."

type Ranked = { platform: DemoPlatform; item: LinkedProject; key: string; score: number; covers: string[]; related: string[] }
type Shown = { result: DemoResult; warnings: string[]; live: boolean }
type Detail = { kind: "plan"; key: string } | { kind: "journey"; id: string }

const linkedPlatforms = (session: Account | null) => (session ? MOCK.platforms.filter((platform) => session.linked[platform.name]) : [])

/** Your past work on the included accounts, ranked by how well it fits the target jobs. `work` is the sample's
    repos, or (Live API) your real GitHub repos. */
function rankWork(analysis: JobAnalysis, platforms: DemoPlatform[], work: Record<string, LinkedProject[]>): Ranked[] {
  return platforms
    .filter((platform) => work[platform.name])
    .flatMap((platform) => work[platform.name].map((item) => ({ platform, item, key: `${platform.name}:${item.name}`, ...scoreProject(analysis, platform.name, item) })))
    .sort((a, b) => b.score - a.score || Number(b.item.pinned) - Number(a.item.pinned) || b.item.stars - a.item.stars)
}
/** The work ticked for you: everything that fits (no forks), or your pinned work when nothing does. */
function seedPicks(ranked: Ranked[]) {
  const eligible = ranked.filter((entry) => !entry.item.fork)
  const matching = eligible.filter((entry) => entry.score >= 15)
  const pinned = eligible.filter((entry) => entry.item.pinned)
  // real repos have no pinned flag: fall back to your three best-ranked ones
  return new Set((matching.length ? matching : pinned.length ? pinned : eligible.slice(0, 3)).map((entry) => entry.key))
}
const toLinkedProject = (repo: GitHubRepo): LinkedProject => ({ name: repo.name, description: repo.description, language: repo.language, stars: repo.stars, pinned: false, fork: repo.fork })
type RepoList = { handle: string; repos: LinkedProject[]; limit: number } | { handle: string; error: string }

// live: the Live API switch is on and the backend answered, so your own analyses run on the backend (Try an example
// always uses the sample, since its accounts aren't real).
export function Analyze({ live = false }: { live?: boolean }) {
  const store = useStore()
  const { session } = store
  const activeId = store.activeSessionId
  const [job, setJob] = useState("")
  const [resume, setResume] = useState<File | null>(null)
  const [excluded, setExcluded] = useState(new Set<string>())
  const [exampleMode, setExampleMode] = useState(false)
  const [analysis, setAnalysis] = useState<JobAnalysis | null>(null)
  const [picked, setPicked] = useState(new Set<string>())
  const [seededFor, setSeededFor] = useState<string | null>(null)
  const [error, setError] = useState("")
  // a neutral next-step message (not an error), e.g. after the first press ranks your work
  const [notice, setNotice] = useState("")
  const [running, setRunning] = useState(false)
  const [stage, setStage] = useState(0)
  // the stages the progress card lists: the sample's, or the backend's once a live run reports them
  const [stages, setStages] = useState<[string, string][]>(ANALYSIS_STAGES)
  const [shown, setShown] = useState<Shown | null>(null)
  const [location, setLocation] = useState("all")
  const [detail, setDetail] = useState<Detail | null>(null)
  const [dockOpen, setDockOpen] = useState(false)
  // bumped to remount (and so clear) the resume file input
  const [fileKey, setFileKey] = useState(0)
  // your real GitHub repos for the picker (Live API), fetched once per handle
  const [repoList, setRepoList] = useState<RepoList | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const resultsRef = useRef<HTMLDivElement>(null)
  const pickerRef = useRef<HTMLDivElement>(null)

  const platforms = linkedPlatforms(session)
  const included = platforms.filter((platform) => !excluded.has(platform.name))
  const profileLines = included.map((platform) => linkedProfileUrl(platform, session!.linked[platform.name].handle))
  const hasPractical = included.some((platform) => platform.practical)
  const stale = !analysis || analysis.text !== job.trim()
  // Live API (and not the example): the picker lists your real GitHub repos, and the ones you tick are deep-scanned
  const liveWork = live && !exampleMode
  const githubHandle = liveWork && session?.linked.GitHub && !excluded.has("GitHub") ? session.linked.GitHub.handle : null
  const repos = repoList && repoList.handle === githubHandle ? repoList : null
  const work: Record<string, LinkedProject[]> = !liveWork ? MOCK.linked_projects : repos && "repos" in repos ? { GitHub: repos.repos } : {}
  const workKey = !liveWork ? "sample" : `live:${githubHandle}:${repos ? "ready" : "loading"}`
  const ranked = analysis && !stale ? rankWork(analysis, included, work) : []
  const pickerVisible = ranked.length > 0
  // Tick the work that fits, once per job text and list of work (the real list can arrive after the job is read);
  // your own ticks are kept after that. Set while rendering, React's pattern for adjusting state to a change.
  const seedKey = `${job.trim()}\n${workKey}`
  if (pickerVisible && seededFor !== seedKey) {
    setPicked(seedPicks(ranked))
    setSeededFor(seedKey)
  }

  useEffect(() => {
    if (!githubHandle) return
    let current = true
    api.getGitHubRepos(githubHandle).then(
      (body) => current && setRepoList({ handle: githubHandle, repos: body.repos.map(toLinkedProject), limit: body.scan_limit }),
      (err: unknown) => current && setRepoList({ handle: githubHandle, error: err instanceof Error ? err.message : String(err) }),
    )
    return () => {
      current = false
    }
  }, [githubHandle])
  // Forks are hard-flagged: they can't be deep-scanned as your work.
  const pickedKeys = ranked.filter((entry) => !entry.item.fork && picked.has(entry.key)).map((entry) => entry.key)

  // ---- sessions ----
  function resetForm() {
    setJob("")
    setResume(null)
    setFileKey((key) => key + 1)
    setExcluded(new Set())
    setExampleMode(false)
    setAnalysis(null)
    setPicked(new Set())
    setSeededFor(null)
    setError("")
    setNotice("")
    setShown(null)
  }
  function newSession() {
    update((s) => void (s.activeSessionId = null))
    resetForm()
  }
  function loadSession(item: SavedAnalysis) {
    resetForm()
    const scanned = new Set(item.profiles.split("\n").map((line) => MOCK.platforms.find((p) => line.includes(p.host))?.name).filter(Boolean))
    setExcluded(new Set(platforms.map((platform) => platform.name).filter((name) => !scanned.has(name))))
    setExampleMode(item.example)
    setJob(item.job)
    setLocation(item.location || "all")
    setAnalysis(readJobRequirements(item.job.trim(), [...scanned] as string[]))
    setPicked(new Set(item.projects))
    setSeededFor(`${item.job.trim()}\n${workKey}`)
    setShown({ result: item.result, warnings: item.warnings, live: Boolean(item.live) })
    setDockOpen(false)
  }
  // Another page (or the dock) asked to open a saved analysis: load it while rendering, then clear the request.
  if (store.openSession && session) {
    const shared = getState()
    const item = session.analyses.find((entry) => entry.id === shared.openSession)
    shared.openSession = null
    shared.activeSessionId = item?.id ?? shared.activeSessionId
    if (item) loadSession(item)
  }
  const activeItem = session?.analyses.find((entry) => entry.id === activeId)

  // ---- job → requirements → ranked work ----
  function readJobs(text = job.trim(), from = included, list = work, key = workKey) {
    if (!text) return null
    const next = readJobRequirements(text, from.map((platform) => platform.name))
    setAnalysis(next)
    const ranking = rankWork(next, from, list)
    let picks = picked
    // Tick the work that fits, once per set of jobs; your own ticks are kept after that.
    if (seededFor !== `${text}\n${key}`) {
      picks = seedPicks(ranking)
      setPicked(picks)
      setSeededFor(`${text}\n${key}`)
    }
    return { analysis: next, picks: ranking.filter((entry) => !entry.item.fork && picks.has(entry.key)).map((entry) => entry.key), visible: ranking.length > 0 }
  }

  // ---- run ----
  async function run(input: { profiles: string; job: string; resume: File | null; projects: string[] | null; example: boolean; repos?: string[] }) {
    if (running) return
    setRunning(true)
    setError("")
    setNotice("")
    setShown(null)
    setStage(0)
    const useLive = live && !input.example
    let outcome: { result: DemoResult; warnings: string[] }
    if (useLive) {
      try {
        outcome = await runLive(input)
      } catch (err) {
        const reason = (err instanceof Error ? err.message : String(err)).replace(/\.?\s*$/, ".")
        setError(`The live analysis didn't finish: ${reason} Try again, or turn off Live API to see the sample.`)
        setRunning(false)
        setStages(ANALYSIS_STAGES)
        return false
      }
    } else {
      setStages(ANALYSIS_STAGES)
      for (let index = 0; index < ANALYSIS_STAGES.length; index++) {
        setStage(index)
        await new Promise((resolve) => setTimeout(resolve, 350 + Math.random() * 300))
      }
      outcome = buildSampleResult(input)
    }
    const { result, warnings } = outcome
    const { session: current, activeSessionId } = getState()
    if (current) {
      const now = new Date().toISOString()
      update((s) => {
        let item = current.analyses.find((entry) => entry.id === activeSessionId)
        if (!item) {
          item = { id: nextSessionId(), name: result.title, created: now } as SavedAnalysis
          current.analyses.push(item)
        }
        Object.assign(item, { updated: now, profiles: input.profiles, job: input.job, location, projects: input.projects || [], resumeName: input.resume?.name || "", result, warnings, example: input.example, live: useLive })
        s.activeSessionId = item.id
      })
    }
    setShown({ result, warnings, live: useLive })
    setRunning(false)
    setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 60)
    return true
  }

  // The backend reads every linked account you included, deep-scans the GitHub repos you ticked (their code too),
  // and reads the target job, your resume and the location, then reports its own stages while it works.
  async function runLive(input: { profiles: string; job: string; resume: File | null; repos?: string[] }) {
    const form = new FormData()
    form.set("profiles", input.profiles)
    if (input.repos?.length) form.set("repos", input.repos.join("\n"))
    form.set("job", input.job.trim())
    form.set("location", location)
    if (input.resume) form.set("resume", input.resume)
    const { id } = await api.startAnalysis(form)
    const status = await api.pollAnalysis(id, (progress) => {
      if (!progress.stages.length) return
      setStages(progress.stages.map((item) => [item.key, item.label]))
      const current = progress.stages.findIndex((item) => item.state !== "done")
      setStage(current === -1 ? progress.stages.length : current)
    })
    if (!status.result) throw new Error("The backend finished without a result.")
    return { result: fromLiveResult(status.result), warnings: status.warnings }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!session) {
      requireLogin("analyze")
      return toast("Log in to run your analysis. We kept your target job.")
    }
    if (!profileLines.length) return setError(platforms.length ? "Include at least one linked account." : "Link an account in your profile first.")
    if (!hasPractical) return setError("Include an account that shows practical work (GitHub, GitLab, Kaggle, CTFtime or itch.io) so the deep scan has evidence to verify.")
    if (!job.trim()) return setError("Add at least one target job: a posting link, its description, or the role you want.")
    if (liveWork && githubHandle && !repos) return setNotice("Your GitHub repos are still loading. Press Deep scan for gaps again in a moment.")
    let projects: string[] | null = pickerVisible ? pickedKeys : null
    if (stale) {
      // Show the ranked work first, so you choose what gets deep-scanned.
      const read = readJobs()
      setTimeout(() => pickerRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 60)
      if (read?.visible) return setNotice("We ranked your past work for this job. Check what to deep-scan above, then press Deep scan for gaps again.")
      projects = null
    }
    if (projects && !projects.length) return setError("Pick at least one piece of work to deep-scan.")
    // Live: the GitHub repos you ticked are the ones the backend deep-scans
    const scanRepos = liveWork ? (projects || []).filter((key) => key.startsWith("GitHub:")).map((key) => key.slice("GitHub:".length)) : []
    if (repos && "limit" in repos && scanRepos.length > repos.limit) return setError(`Pick at most ${repos.limit} repos to deep-scan.`)
    const secrets = [...(secretVault.get("scan")?.keys() ?? [])]
    void run({ profiles: profileLines.join("\n"), job, resume, projects, example: exampleMode, repos: scanRepos }).then((ok) => {
      // the live backend doesn't take secrets: only the sample's simulated sandbox "uses" them
      if (ok && secrets.length && !(live && !exampleMode)) toast(`Deep scan used ${secrets.join(", ")} in its sandbox. Nothing was saved.`)
    })
  }

  // Try an example: signs you in to the demo account if needed, then runs a new session on the sample job.
  function tryExample() {
    if (running) return
    if (!getState().session) login(DEMO_NAME, DEMO_EMAIL)
    const account = getState().session!
    update((s) => void (s.activeSessionId = null))
    resetForm()
    setExampleMode(true)
    const text = MOCK.sample.job.trim()
    setJob(MOCK.sample.job)
    const from = linkedPlatforms(account)
    const read = readJobs(text, from, MOCK.linked_projects, "sample")
    void run({ profiles: from.map((platform) => linkedProfileUrl(platform, account.linked[platform.name].handle)).join("\n"), job: MOCK.sample.job, resume: null, projects: read?.visible ? read.picks : null, example: true })
  }

  function pickResume(file: File | undefined) {
    setError("")
    setNotice("")
    if (!file) return setResume(null)
    if (!/\.(pdf|txt)$/i.test(file.name)) return setError("Your resume must be a PDF or .txt file.")
    if (file.size > RESUME_MAX_BYTES) return setError("Your resume is over 5 MB. Export a smaller PDF and try again.")
    setResume(file)
  }

  async function deleteSession() {
    if (!activeItem) return
    const ok = await confirmAction({
      title: `Delete “${activeItem.name}”?`,
      description: "This session and its journeys will be removed. This can’t be undone.",
      confirmLabel: "Delete",
      destructive: true,
    })
    if (!ok) return
    update((s) => {
      s.session!.analyses = s.session!.analyses.filter((entry) => entry !== activeItem)
      s.session!.journeys = s.session!.journeys.filter((journey) => journey.sessionId !== activeItem.id)
    })
    newSession()
    toast("Session deleted.")
  }

  const journeys = sessionJourneys(session, activeId)

  return (
    <div className="relative isolate pt-8">
      <StickerSides column={1152} />
      {/* grid-cols-1 (minmax(0, 1fr)) on phones too: an auto column would grow to fit the widest code snippet */}
      <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-[260px_minmax(0,1fr)]">
        <Dock
          session={session}
          activeId={activeId}
          running={running}
          open={dockOpen}
          onToggle={() => setDockOpen(!dockOpen)}
          onNew={() => {
            newSession()
            document.getElementById("job")?.focus()
          }}
          onOpen={(item) => {
            update((s) => void (s.activeSessionId = item.id))
            loadSession(item)
          }}
        />

        <div className="grid min-w-0 grid-cols-1 gap-5">
          {!session && (
            <BlurFade inView>
              <Card>
                <CardContent className="grid gap-3">
                  <p className="font-semibold">See the whole flow before you sign up</p>
                  <p className="text-sm text-muted-foreground">
                    Explore a sample profile with linked accounts: deep scan, gap map, a journey and check-ins. To scan your own work, log in and link a platform that shows practical work.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button onClick={tryExample}>Explore an example journey</Button>
                    <Button variant="outline" asChild><a href="#login">Log in</a></Button>
                  </div>
                </CardContent>
              </Card>
            </BlurFade>
          )}

          {activeItem && (
            <div className="flex items-start justify-between gap-3">
              <div className="grid min-w-0 flex-1 grid-cols-1 gap-0.5">
                <label htmlFor="sessionName" className="sr-only">Session name</label>
                <input
                  id="sessionName"
                  maxLength={80}
                  value={activeItem.name}
                  onChange={(e) => update(() => void (activeItem.name = e.target.value || activeItem.result.title))}
                  className="w-full min-w-0 rounded-md bg-transparent px-1 font-heading text-2xl leading-[.94] font-semibold tracking-[-.055em] text-[#343434] outline-none dark:text-[#e6edf3] hover:bg-muted/60 focus:bg-muted/60"
                />
                <p className="px-1 text-xs text-muted-foreground">
                  {[`Saved ${dateTime(activeItem.updated)}`, activeItem.resumeName ? `Resume: ${activeItem.resumeName}` : ""].filter(Boolean).join(" · ")}
                </p>
              </div>
              <Button variant="outline" size="sm" onClick={deleteSession} disabled={running}>Delete</Button>
            </div>
          )}

          <BlurFade inView delay={0.05}>
            <Card>
              <CardContent>
                <form className="grid grid-cols-1 gap-5" onSubmit={submit}>
                  {/* Accounts to scan */}
                  <div className="grid gap-2">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="text-sm font-medium">
                        Accounts to scan{" "}
                        {platforms.length > 0 && <span className="ml-2 font-normal text-muted-foreground">{included.length} of {platforms.length} included</span>}
                      </p>
                      <a href="#profile" className="text-sm text-cyan-700 hover:underline dark:text-[#58a6ff]">Manage linked accounts</a>
                    </div>
                    {!session ? (
                      <p className="text-sm text-muted-foreground">Log in to see your linked accounts.</p>
                    ) : !platforms.length ? (
                      <p className="text-sm text-muted-foreground">No linked accounts yet. <a href="#profile" className="text-cyan-700 hover:underline dark:text-[#58a6ff]">Link one</a> to scan your work.</p>
                    ) : (
                      <ul className="grid max-h-60 gap-2 overflow-y-auto pr-1" aria-live="polite">
                        {platforms.map((platform) => {
                          const on = !excluded.has(platform.name)
                          return (
                            <li key={platform.name}>
                              <label className={cn("flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 transition-colors", on ? "border-emerald-200 bg-emerald-50/50 dark:border-emerald-900 dark:bg-emerald-950/30" : "hover:bg-muted/50")}>
                                <input
                                  type="checkbox"
                                  className="size-4 accent-cyan-600"
                                  checked={on}
                                  disabled={running}
                                  onChange={() => {
                                    const next = new Set(excluded)
                                    if (on) next.add(platform.name)
                                    else next.delete(platform.name)
                                    setExcluded(next)
                                    setError("")
                                    setNotice("")
                                  }}
                                />
                                <PlatformLogo name={platform.name} />
                                <span className="grid min-w-0 flex-1 grid-cols-1">
                                  <strong className="text-sm font-medium">{platform.name}</strong>
                                  <span className="truncate text-xs text-muted-foreground">@{session.linked[platform.name].handle} · {platform.evidence}</span>
                                </span>
                                {platform.practical && <span className="rounded-md bg-cyan-50 px-2 py-0.5 text-[11px] font-medium text-cyan-800 dark:bg-[#388bfd1a] dark:text-[#58a6ff]">Practical work</span>}
                              </label>
                            </li>
                          )
                        })}
                      </ul>
                    )}
                    {session && !hasPractical && (
                      <p className="text-sm text-rose-600 dark:text-rose-400">
                        {!platforms.length
                          ? "Link GitHub, GitLab, Kaggle, CTFtime or itch.io in your profile so the deep scan has work to verify."
                          : "Include at least one account that shows practical work: GitHub, GitLab, Kaggle, CTFtime or itch.io."}
                      </p>
                    )}
                  </div>

                  <Collapsible
                    title={<>Private access and secrets <span className="font-normal text-muted-foreground">(optional)</span></>}
                    aside={secretVault.get("scan")?.size ? `${secretVault.get("scan")!.size} set` : ""}
                  >
                    <p className="text-xs text-muted-foreground">
                      Add an access token so the deep scan can read private repos and notebooks, or keys your projects need to run. Kept in this tab's memory only: never saved to your account or this browser, never shown to the AI model or written to a log, and gone when you reload or log out. Only the scan's sandbox receives them, as environment variables, and it is destroyed afterwards. Use read-only tokens with the least access you can.
                    </p>
                    <SecretsEditor scope="scan" disabled={running} suggestions={platforms.map((platform) => PLATFORM_TOKENS[platform.name]).filter(Boolean)} />
                  </Collapsible>

                  {/* Resume */}
                  <div className="grid gap-2">
                    <Label htmlFor="resume">Resume <span className="font-normal text-muted-foreground">(optional)</span></Label>
                    <input key={fileKey} ref={fileInput} id="resume" type="file" accept=".pdf,.txt" className="sr-only" onChange={(e) => pickResume(e.target.files?.[0])} />
                    {resume ? (
                      <div className="flex items-center justify-between rounded-lg border bg-muted/40 px-3 py-2.5 text-sm">
                        <span className="flex min-w-0 items-center gap-2">
                          <FileText className="size-4 shrink-0 text-cyan-700 dark:text-[#58a6ff]" />
                          <span className="truncate">{resume.name}</span>
                          <span className="shrink-0 text-xs text-muted-foreground">{Math.ceil(resume.size / 1024)} KB</span>
                        </span>
                        <Button type="button" variant="ghost" size="icon-sm" disabled={running} onClick={() => { setResume(null); setFileKey((key) => key + 1) }} aria-label="Remove attached resume"><X /></Button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => fileInput.current?.click()}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => { e.preventDefault(); pickResume(e.dataTransfer.files[0]) }}
                        className="flex items-center justify-center gap-2 rounded-lg border border-dashed px-3 py-4 text-sm text-muted-foreground transition-colors hover:border-cyan-300 hover:bg-cyan-50/40 hover:text-foreground dark:hover:border-[#388bfd66] dark:hover:bg-[#388bfd1a]"
                      >
                        <Upload className="size-4" /> Drop your resume here, or <span className="font-medium text-cyan-700 dark:text-[#58a6ff]">browse</span>
                      </button>
                    )}
                    <p className="text-xs text-muted-foreground">PDF or .txt up to 5 MB. Counts as evidence with less weight than code: a claim on its own tops out at Partial.</p>
                  </div>

                  {/* Target job */}
                  <div className="grid gap-2">
                    <Label htmlFor="job">Target job</Label>
                    <Textarea id="job" rows={5} className="max-h-64" required value={job} onChange={(e) => setJob(e.target.value)} placeholder="Paste the job posting link, or the role and its description." />
                    <p className="text-xs text-muted-foreground">Everything is mapped against this. Paste the whole posting as it is. For several postings of the same role, put a line with --- between them (up to 5).</p>
                  </div>

                  {pickerVisible && (
                    <div ref={pickerRef} className="grid scroll-mt-24 gap-2 rounded-xl border bg-muted/30 p-3 sm:p-4">
                      <p className="text-sm font-medium">Past work to deep-scan <span className="ml-2 font-normal text-muted-foreground">{pickedKeys.length} of {ranked.length} selected</span></p>
                      <p className="text-xs text-muted-foreground">Ranked against the job. Untick anything that no longer shows your skills, like old coursework.</p>
                      <ol className="grid max-h-[26rem] gap-2 overflow-y-auto pr-1">
                        {ranked.map((entry) => (
                          <PickRow
                            key={entry.key}
                            entry={entry}
                            handle={session?.linked[entry.platform.name]?.handle ?? ""}
                            checked={!entry.item.fork && picked.has(entry.key)}
                            disabled={running}
                            onChange={(on) => {
                              const next = new Set(picked)
                              if (on) next.add(entry.key)
                              else next.delete(entry.key)
                              setPicked(next)
                            }}
                          />
                        ))}
                      </ol>
                    </div>
                  )}
                  {liveWork && githubHandle && !repos && <p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" />Loading your GitHub repos…</p>}
                  {repos && "error" in repos && (
                    <p className="text-xs text-rose-600 dark:text-rose-400">Couldn't load your GitHub repos for the deep scan: {repos.error}</p>
                  )}
                  {liveWork && !githubHandle && profileLines.length > 0 && (
                    <p className="text-xs text-muted-foreground">The live deep scan reads code from GitHub repos. Link and include GitHub to pick which ones; your other accounts are still read.</p>
                  )}
                  {pickerVisible && liveWork && repos && "limit" in repos && (
                    <p className="text-xs text-muted-foreground">The deep scan reads key source and config files from up to {repos.limit} repos you tick, plus their READMEs and languages.</p>
                  )}
                  {analysis && !stale && !pickerVisible && !liveWork && profileLines.length > 0 && (
                    <p className="text-xs text-muted-foreground">Bind a platform that shows your work — GitHub, GitLab, Kaggle, CTFtime or itch.io — and your past work will be ranked here for a deep scan.</p>
                  )}

                  {error && (
                    <Alert variant="destructive">
                      <TriangleAlert />
                      <AlertDescription>{error}</AlertDescription>
                    </Alert>
                  )}
                  {notice && !error && (
                    <Alert className="border-cyan-200 bg-cyan-50/60 dark:border-[#388bfd66] dark:bg-[#388bfd1a]">
                      <Info />
                      <AlertDescription>{notice}</AlertDescription>
                    </Alert>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
                    <Button type="button" variant="outline" disabled={running} onClick={tryExample}>Try an example</Button>
                    <ShimmerButton type="submit" disabled={running} background="var(--brand-button)" className="h-9 px-5 text-sm font-medium disabled:opacity-60">
                      {running ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Sparkles className="mr-2 size-4" />}
                      Deep scan for gaps
                    </ShimmerButton>
                  </div>
                </form>
              </CardContent>
            </Card>
          </BlurFade>

          {running && <Progressing stage={stage} stages={stages} />}
          <div ref={resultsRef} className="scroll-mt-24">
            {shown && !running && (
              <Results
                key={activeId ?? "new"}
                shown={shown}
                session={session}
                journeys={journeys}
                location={location}
                onLocation={(value) => {
                  setLocation(value)
                  if (activeItem) update(() => void (activeItem.location = value))
                }}
                onDetail={setDetail}
              />
            )}
          </div>
        </div>
      </div>

      <DetailDialog detail={detail} onDetail={setDetail} shown={shown} session={session} sessionId={activeId} journeys={journeys} />
    </div>
  )
}

// ---- Dock ------------------------------------------------------------------------------------------------------

function ageBucket(iso: string) {
  const days = (Date.now() - new Date(iso).getTime()) / 86400000
  return days < 1 ? "Today" : days < 7 ? "Previous 7 days" : "Older"
}

function Dock({ session, activeId, running, open, onToggle, onNew, onOpen }: {
  session: Account | null
  activeId: string | null
  running: boolean
  open: boolean
  onToggle: () => void
  onNew: () => void
  onOpen: (item: SavedAnalysis) => void
}) {
  const items = session ? [...session.analyses].sort((a, b) => b.updated.localeCompare(a.updated)) : []
  const groups = items.map((item, index) => {
    const group = ageBucket(item.updated)
    return index === 0 || group !== ageBucket(items[index - 1].updated) ? group : null
  })
  return (
    <aside aria-label="Your analyses" className="md:sticky md:top-24">
      <Card className="gap-3 py-4">
        <CardContent className="grid gap-3 px-3">
          <a
            href={session ? "#profile" : "#login"}
            onClick={() => !session && update((s) => void (s.authNext = "analyze"))}
            aria-label={session ? `Open your profile, ${session.name}` : "Log in"}
            className="flex items-center gap-3 rounded-lg px-1.5 py-1 transition-colors hover:bg-muted"
          >
            <Avatar name={session ? initials(session.name) : "?"} className="size-9 text-sm" />
            <span className="grid min-w-0 flex-1 grid-cols-1">
              <strong className="truncate font-heading text-lg leading-tight font-semibold tracking-[-.055em] text-[#343434] dark:text-[#e6edf3]">{session ? session.name : "Log in"}</strong>
              <span className="truncate text-xs text-muted-foreground">{session ? session.email : "to save your sessions"}</span>
            </span>
            <ChevronRight className="size-4 text-muted-foreground" />
          </a>
          <Button onClick={onNew} disabled={running}><Plus /> New analysis</Button>
          <button type="button" className="flex items-center justify-between rounded-md px-1.5 text-sm font-medium md:hidden" aria-expanded={open} onClick={onToggle}>
            Sessions <span aria-hidden>{open ? "−" : "+"}</span>
          </button>
          <section aria-labelledby="sessionsLabel" className={cn("grid gap-1 border-t pt-3", !open && "hidden md:grid")}>
            <p id="sessionsLabel" className="px-1.5 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
              Sessions {items.length > 0 && <span className="font-normal">· {items.length}</span>}
            </p>
            {!session ? (
              <p className="px-1.5 text-xs text-muted-foreground">Log in and every analysis you run is saved here, with the projects and job you chose.</p>
            ) : !items.length ? (
              <p className="px-1.5 text-xs text-muted-foreground">No sessions yet. Run an analysis and it's saved here.</p>
            ) : (
              <ul className="grid gap-0.5">
                {items.map((item, index) => {
                  const heading = groups[index]
                  const tier = overallOf(item.result.skills.map((skill) => skill.tier))
                  const active = item.id === activeId
                  return (
                    <li key={item.id}>
                      {heading && <p className="px-1.5 pt-2 pb-1 text-[11px] text-muted-foreground">{heading}</p>}
                      <button
                        type="button"
                        onClick={() => onOpen(item)}
                        disabled={running}
                        aria-current={active ? "true" : undefined}
                        className={cn("flex w-full items-start gap-2.5 rounded-lg border border-transparent px-1.5 py-1.5 text-left transition-colors hover:bg-muted", active && "border-cyan-300 bg-cyan-50/70 dark:border-[#388bfd66] dark:bg-[#388bfd1a]")}
                      >
                        <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", TIER_STYLES[tier].dot)} />
                        <span className="grid min-w-0">
                          <strong className="truncate text-sm font-medium">{item.name}</strong>
                          <span className="text-xs text-muted-foreground">{timeAgo(item.updated)} · {TIER_LABELS[tier].label}</span>
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        </CardContent>
      </Card>
    </aside>
  )
}

// ---- Form pieces -----------------------------------------------------------------------------------------------

function Collapsible({ title, aside, open: initial = false, children, className }: { title: ReactNode; aside?: ReactNode; open?: boolean; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(initial)
  return (
    <div className={cn("rounded-lg border", className)}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 px-3.5 py-3 text-left text-sm font-medium">
        <span className="flex-1">{title}</span>
        {aside && <span className="text-xs font-normal text-muted-foreground">{aside}</span>}
        <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && <div className="grid grid-cols-1 gap-3 border-t px-3.5 py-3">{children}</div>}
    </div>
  )
}

/** Names and masked values of the secrets in one scope; values never come back out. */
function SecretsEditor({ scope, disabled, suggestions }: { scope: string; disabled?: boolean; suggestions: string[] }) {
  useStore()
  const [name, setName] = useState("")
  const [value, setValue] = useState("")
  const [error, setError] = useState("")
  const names = [...(secretVault.get(scope)?.keys() ?? [])]
  const offered = suggestions.filter((suggestion) => !names.includes(suggestion))

  function add() {
    let key = name.trim().toUpperCase().replace(/[\s-]+/g, "_")
    let secret = value
    // a pasted "NAME=value" line fills both fields
    if (!key && /^[A-Za-z_][A-Za-z0-9_]*=/.test(secret)) [key, secret] = [secret.slice(0, secret.indexOf("=")).toUpperCase(), secret.slice(secret.indexOf("=") + 1)]
    secret = secret.trim()
    const vault = secretVault.get(scope) ?? new Map<string, string>()
    if (!SECRET_NAME_RE.test(key)) return setError("Use a name like OPENAI_API_KEY: capital letters, digits and underscores, not starting with a digit.")
    if (!secret) return setError(`Paste the value for ${key}.`)
    if (secret.length > MAX_SECRET_LENGTH) return setError(`That value is too long (over ${MAX_SECRET_LENGTH} characters).`)
    if (!vault.has(key) && vault.size >= MAX_SECRETS) return setError(`At most ${MAX_SECRETS} secrets.`)
    vault.set(key, secret)
    secretVault.set(scope, vault)
    setName("")
    setValue("")
    setError("")
    update()
    toast(`${key} added. It stays in this tab only.`)
  }
  function remove(key: string) {
    secretVault.get(scope)?.delete(key)
    if (!secretVault.get(scope)?.size) secretVault.delete(scope)
    update()
  }
  const onEnter = (event: React.KeyboardEvent) => {
    if (event.key !== "Enter") return
    event.preventDefault()
    add()
  }

  return (
    <div className="grid gap-2">
      {names.length > 0 && (
        <ul className="grid gap-1">
          {names.map((key) => (
            <li key={key} className="flex items-center gap-3 rounded-md border px-2.5 py-1.5 text-sm">
              <code className="font-mono text-xs font-semibold">{key}</code>
              <span className="flex-1 text-muted-foreground" aria-label="value hidden">••••••••</span>
              <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => remove(key)}>Remove</Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <Input className="min-w-40 flex-1 font-mono text-xs" placeholder="NAME, e.g. OPENAI_API_KEY" aria-label="Secret name" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={64} disabled={disabled} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={onEnter} />
        <Input className="min-w-40 flex-1" type="password" placeholder="Value" aria-label="Secret value" autoComplete="new-password" spellCheck={false} maxLength={MAX_SECRET_LENGTH} disabled={disabled} value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={onEnter} />
        <Button type="button" variant="outline" disabled={disabled} onClick={add}>Add</Button>
      </div>
      {offered.length > 0 && !disabled && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-muted-foreground">Suggested:</span>
          {offered.map((suggestion) => (
            <button key={suggestion} type="button" onClick={() => setName(suggestion)} className="rounded-full border px-2 py-0.5 font-mono text-[11px] hover:bg-muted">+ {suggestion}</button>
          ))}
        </div>
      )}
      {error && <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}
    </div>
  )
}

const FIT_STYLES = {
  strong: { border: "border-cyan-400 dark:border-[#58a6ff]", text: "text-emerald-600 dark:text-emerald-400" },
  some: { border: "border-cyan-200 dark:border-[#388bfd66]", text: "text-amber-600 dark:text-amber-400" },
  weak: { border: "", text: "text-muted-foreground" },
  none: { border: "", text: "text-muted-foreground" },
}

// Soft colours for skill pills, picked from the skill's name so a skill keeps its colour in every row.
const SKILL_TINTS = [
  "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-900 dark:bg-sky-950/50 dark:text-sky-300",
  "border-violet-200 bg-violet-50 text-violet-800 dark:border-violet-900 dark:bg-violet-950/50 dark:text-violet-300",
  "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300",
  "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-300",
  "border-pink-200 bg-pink-50 text-pink-800 dark:border-pink-900 dark:bg-pink-950/50 dark:text-pink-300",
  "border-teal-200 bg-teal-50 text-teal-800 dark:border-teal-900 dark:bg-teal-950/50 dark:text-teal-300",
]
const skillTint = (name: string) => SKILL_TINTS[[...name].reduce((sum, ch) => (sum * 31 + ch.charCodeAt(0)) >>> 0, 7) % SKILL_TINTS.length]

function PickRow({ entry, checked, disabled, onChange }: { entry: Ranked; handle: string; checked: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  const { item, platform, score, covers, related } = entry
  const fit = suitability(score)
  return (
    <li>
      <label className={cn("flex cursor-pointer gap-3 rounded-lg border bg-background p-3 transition-colors", item.fork ? "cursor-not-allowed opacity-60" : FIT_STYLES[fit.key].border, checked && "ring-1 ring-cyan-500/40")}>
        <input type="checkbox" className="mt-1 size-4 accent-cyan-600" checked={checked} disabled={item.fork || disabled} onChange={(e) => onChange(e.target.checked)} />
        <PlatformLogo name={platform.name} className="mt-0.5" />
        <span className="grid min-w-0 flex-1 gap-0.5 text-sm">
          <span className="flex flex-wrap items-center gap-2">
            <strong className="font-medium">{item.name}</strong>
            {/* phones: the match label sits beside the name instead of taking a column of its own */}
            {!item.fork && <span className={cn("text-[11px] font-medium sm:hidden", FIT_STYLES[fit.key].text)}>{fit.label}</span>}
            {item.fork ? (
              <span className="rounded bg-rose-50 px-1.5 text-[11px] text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">Fork: can't count as your work</span>
            ) : item.commits === 1 ? (
              <span className="rounded bg-amber-50 px-1.5 text-[11px] text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">1 commit: weak evidence</span>
            ) : null}
          </span>
          <span className="text-xs text-muted-foreground">{item.description}</span>
          {covers.length > 0 && <span className="text-xs">Shows: {covers.join(", ")}</span>}
          {related.length > 0 && (
            <span className="mt-0.5 flex flex-wrap items-center gap-1" aria-label="Related skills">
              {related.map((name) => <Chip key={name} className={cn("py-0 text-[11px]", skillTint(name))}>{name}</Chip>)}
            </span>
          )}
        </span>
        {!item.fork && <span className={cn("hidden shrink-0 self-center text-xs font-medium sm:block", FIT_STYLES[fit.key].text)}>{fit.label}</span>}
      </label>
    </li>
  )
}

function Progressing({ stage, stages }: { stage: number; stages: [string, string][] }) {
  const done = Math.min(stage, stages.length)
  return (
    <BlurFade inView>
      <Card role="status">
        <CardContent className="grid gap-4">
          <div className="flex items-center justify-between gap-4">
            <p className="flex items-center gap-2 font-medium">
              <Loader2 className="size-4 animate-spin text-cyan-700 dark:text-[#58a6ff]" />
              {stages[stage]?.[1] || "Finishing up…"}
            </p>
            <span className="text-sm text-muted-foreground tabular-nums">{done}/{stages.length}</span>
          </div>
          <Progress value={Math.max(4, (done / stages.length) * 100)} />
          <ol className="grid gap-1.5 text-sm sm:grid-cols-2">
            {stages.map(([key, label], index) => (
              <li key={key} className={cn("flex items-center gap-2", index < stage && "text-muted-foreground", index > stage && "text-muted-foreground/50", index === stage && "font-medium")}>
                {index < stage ? <Check className="size-4 text-emerald-600 dark:text-emerald-400" /> : index === stage ? <Loader2 className="size-4 animate-spin text-cyan-700 dark:text-[#58a6ff]" /> : <span className="size-4 rounded-full border border-dashed" />}
                {label}
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>
    </BlurFade>
  )
}

// ---- Results ---------------------------------------------------------------------------------------------------

function Results({ shown, session, journeys, location, onLocation, onDetail }: {
  shown: Shown
  session: Account | null
  journeys: Journey[]
  location: string
  onLocation: (value: string) => void
  onDetail: (detail: Detail) => void
}) {
  const { result, warnings } = shown
  const gains = journeyGains(journeys)
  const tiers = result.skills.map((skill) => effectiveTier(skill, gains))
  const overall = overallOf(tiers)
  const counts = ([3, 2, 1] as Tier[]).map((tier) => tiers.filter((value) => value === tier).length)
  const raised = result.skills.filter((skill) => effectiveTier(skill, gains) > skill.tier).length
  const level = SENIORITY[result.seniority] ?? SENIORITY.entry
  const bound = new Set(Object.keys(session?.linked || {}))
  const plan = buildPlan(result, bound)

  return (
    <div className="grid min-w-0 grid-cols-1 gap-5">
      {warnings.length > 0 && (
        <Alert className="border-amber-200 bg-amber-50/60 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <TriangleAlert />
          <AlertTitle>Some sources couldn't be used</AlertTitle>
          <AlertDescription><ul className="list-disc pl-4">{warnings.map((w) => <li key={w}>{w}</li>)}</ul></AlertDescription>
        </Alert>
      )}

      <BlurFade inView>
        <MagicCard className="rounded-xl" gradientColor="var(--brand-glow)" gradientFrom="var(--brand-from)" gradientTo="var(--brand-to)">
          <div className="grid grid-cols-1 items-center gap-5 p-4 sm:grid-cols-[auto_1fr_auto] sm:gap-6 sm:p-6">
            <TierRing tier={overall} />
            <div>
              <div className="mb-2 flex flex-wrap gap-1.5">
                <Badge variant="secondary">{level.label}</Badge>
                <Badge variant="outline">{shown.live ? "Live analysis" : "Sample result"}</Badge>
              </div>
              <h2 className="text-2xl font-semibold tracking-tight">{result.title}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{raised ? `${raised} requirement${raised === 1 ? "" : "s"} raised by passed journeys.` : level.note}</p>
            </div>
            <div className="grid grid-cols-3 gap-3 text-center">
              {([3, 2, 1] as Tier[]).map((tier, i) => (
                <div key={tier} className="min-w-20 rounded-lg border bg-background/60 px-3 py-2">
                  <NumberTicker value={counts[i]} className={cn("text-2xl font-semibold tabular-nums", TIER_STYLES[tier].text)} />
                  <p className="text-[11px] text-muted-foreground">{TIER_LABELS[tier].short}</p>
                </div>
              ))}
            </div>
          </div>
        </MagicCard>
      </BlurFade>

      <BlurFade inView delay={0.05}>
        <Card>
          <CardHeader>
            <CardTitle>Gap analysis</CardTitle>
            <CardDescription>Expand a requirement to see its evidence and what's missing.</CardDescription>
          </CardHeader>
          <CardContent>
            <Accordion type="multiple" className="grid grid-cols-1 gap-2">
              {result.skills.map((skill) => {
                const tier = effectiveTier(skill, gains)
                const journey = journeyForSkill(journeys, skill.name)
                const cells = skill.evidence.reduce((sum, item) => sum + staticCells(item).length, 0)
                return (
                  <AccordionItem key={skill.name} value={skill.name} className={cn("rounded-lg border border-l-4 px-4 last:border-b", TIER_STYLES[tier].border)}>
                    <AccordionTrigger className="items-center gap-4 hover:no-underline">
                      <span className="grid min-w-0 flex-1 gap-0.5 text-left">
                        <span className="font-medium">{skill.name}</span>
                        <span className="line-clamp-3 text-xs font-normal text-muted-foreground sm:line-clamp-1">{skill.requirement}</span>
                        {/* phones: the tier badge goes under the requirement, so the requirement gets the full width */}
                        <span className="mt-1 sm:hidden"><TierBadge tier={tier} label={tier > skill.tier ? `${TIER_WORDS[tier]} · raised by journey` : undefined} /></span>
                      </span>
                      <span className="hidden shrink-0 sm:block"><TierBadge tier={tier} label={tier > skill.tier ? `${TIER_WORDS[tier]} · raised by journey` : undefined} /></span>
                    </AccordionTrigger>
                    <AccordionContent className="grid grid-cols-1 gap-4 pb-5">
                      {journey && <JourneyStrip journey={journey} onOpen={() => onDetail({ kind: "journey", id: journey.id })} />}
                      {tier < 3 && skill.next_steps.length > 0 && (
                        <div className="rounded-lg border border-cyan-100 bg-cyan-50/50 p-3.5 dark:border-[#388bfd66] dark:bg-[#388bfd1a]">
                          <Eyebrow className="mb-2 text-cyan-800 dark:text-[#58a6ff]">What to address</Eyebrow>
                          <ul className="grid gap-1.5 text-sm">{skill.next_steps.map((step) => <NextStep key={step} step={step} />)}</ul>
                        </div>
                      )}
                      {skill.evidence.length ? (
                        <Collapsible
                          open
                          className="border-dashed"
                          title={<Eyebrow>Evidence</Eyebrow>}
                          aside={`${skill.evidence.length} source${skill.evidence.length === 1 ? "" : "s"} · ${cells} static check${cells === 1 ? "" : "s"}`}
                        >
                          <ol className="grid grid-cols-1 gap-3">{skill.evidence.map((item) => <EvidenceRow key={item.label} item={item} />)}</ol>
                        </Collapsible>
                      ) : (
                        <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground"><strong className="text-foreground">No evidence found.</strong> Start a journey from the plan to build some.</p>
                      )}
                    </AccordionContent>
                  </AccordionItem>
                )
              })}
            </Accordion>
          </CardContent>
        </Card>
      </BlurFade>

      <BlurFade inView delay={0.05}>
        <Card>
          <CardHeader>
            <CardTitle>Gap-closing plan</CardTitle>
            <CardDescription>Ranked by how far each moves your gaps. Open one to see its pass/fail criteria and start a journey.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            <Plan plan={plan} skills={result.skills} journeys={journeys} onOpen={(key) => {
              const journey = journeys.find((entry) => entry.key === key)
              onDetail(journey ? { kind: "journey", id: journey.id } : { kind: "plan", key })
            }} />
          </CardContent>
        </Card>
      </BlurFade>

      {journeys.length > 0 && (
        <BlurFade inView delay={0.05}>
          <Card>
            <CardHeader><CardTitle>Your journeys</CardTitle></CardHeader>
            <CardContent className="grid gap-3 md:grid-cols-2">
              {[...journeys]
                .sort((a, b) => Number(a.status === "closed") - Number(b.status === "closed") || String(b.started).localeCompare(String(a.started)))
                .map((journey) => <JourneyCard key={journey.id} journey={journey} onOpen={() => onDetail({ kind: "journey", id: journey.id })} />)}
            </CardContent>
          </Card>
        </BlurFade>
      )}

      <BlurFade inView delay={0.05}>
        <Opportunities result={result} location={location} onLocation={onLocation} />
      </BlurFade>
    </div>
  )
}

function EvidenceRow({ item }: { item: DemoEvidence }) {
  const cells = staticCells(item)
  const kind = item.kind === "repo" && cells.length ? "Code" : EVIDENCE_KINDS[item.kind ?? ""]
  const tag = kind && kind !== item.source ? `${item.source} · ${kind}` : item.source
  const strength = evidenceStrength(item)
  const url = /^https?:\/\//i.test(item.url) ? item.url : ""
  return (
    <li className={cn("grid min-w-0 grid-cols-1 gap-2 rounded-lg border p-3", strength.level === "thin" && "border-dashed")}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge variant="secondary" className="font-normal">{tag}</Badge>
        {url ? (
          <a href={url} target="_blank" rel="noopener noreferrer" className="font-medium text-cyan-700 hover:underline dark:text-[#58a6ff]">{item.label} ↗</a>
        ) : (
          <span className="font-medium">{item.label}</span>
        )}
      </div>
      {CODE_KINDS.has(item.kind ?? "") ? <Code>{item.snippet}</Code> : <p className="border-l-2 pl-3 text-sm text-muted-foreground italic">{item.snippet}</p>}
      {item.note && <p className="text-sm"><strong>What it shows:</strong> {item.note}</p>}
      <p className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className={cn("rounded-full px-2 py-0.5 font-medium", strength.level === "direct" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" : strength.level === "medium" ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" : "bg-muted text-muted-foreground")}>
          {STRENGTH_LABELS[strength.level]}
        </span>
        {strength.factors.map(([state, text]) => (
          <span key={text} className={cn("rounded-full border px-2 py-0.5", state === "ok" ? "text-emerald-700 dark:text-emerald-400" : state === "warn" ? "text-amber-700 dark:text-amber-400" : "text-rose-700 dark:text-rose-400")}>
            {state === "ok" ? "✓ " : state === "bad" ? "✕ " : "! "}{text}
          </span>
        ))}
      </p>
      {cells.map((cell, index) => (
        <details key={cell.file + index} className="group min-w-0 rounded-md border bg-muted/30">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-2.5 py-2 text-xs">
            <span className="font-semibold tracking-wider text-muted-foreground uppercase">Static analysis{cells.length > 1 ? ` ${index + 1}` : ""}</span>
            <code className="flex-1 truncate font-mono">{cell.file}</code>
            <ChevronDown className="size-3.5 text-muted-foreground transition-transform group-open:rotate-180" />
          </summary>
          <div className="grid grid-cols-1 gap-2 px-2.5 pb-2.5">
            <Code>{cell.code}</Code>
            <p className="text-xs"><strong>Why it counts:</strong> {firstSentence(cell.reasoning)}</p>
          </div>
        </details>
      ))}
    </li>
  )
}

const Code = ({ children }: { children: ReactNode }) => (
  <pre className="min-w-0 max-w-full max-h-48 overflow-auto rounded-md bg-zinc-950 p-3 font-mono text-[12px] leading-relaxed text-zinc-100 dark:border dark:bg-[#010409]"><code>{children}</code></pre>
)

// ---- Plan and journeys -----------------------------------------------------------------------------------------

function Impact({ item, skills }: { item: { skills: string[]; impact?: Record<string, number> }; skills: { name: string; tier: Tier }[] }) {
  const byName = new Map(skills.map((skill) => [skill.name, skill]))
  return (
    <ul className="grid gap-1 rounded-md bg-muted/50 px-2.5 py-2 text-xs">
      {item.skills.map((name) => {
        const from = (byName.get(name)?.tier ?? 1) as Tier
        const to = Math.min(3, from + impactOf(item, name)) as Tier
        return (
          <li key={name} className="flex items-center gap-2">
            <span className="flex-1 font-medium">{name}</span>
            <span><span className={TIER_STYLES[from].text}>{TIER_WORDS[from]}</span> → <span className={TIER_STYLES[to].text}>{TIER_WORDS[to]}</span></span>
            <span className="w-6 text-right font-semibold text-emerald-600 dark:text-emerald-400">+{to - from}</span>
          </li>
        )
      })}
    </ul>
  )
}

function JourneyState({ journey }: { journey: Journey }) {
  if (journey.checking) return <TierBadge tier={2} label="Checking…" />
  if (journey.status === "closed") return <TierBadge tier={3} label="Passed" />
  const { done, total } = journeyProgress(journey)
  return <TierBadge tier={2} label={`In progress · ${done}/${total}`} />
}

function JourneyBar({ journey }: { journey: Journey }) {
  const { done, total, pct } = journeyProgress(journey)
  return (
    <div role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label="Acceptance criteria met" className="h-1.5 overflow-hidden rounded-full bg-muted">
      <span className={cn("block h-full rounded-full transition-[width]", journey.status === "closed" ? "bg-emerald-500" : "bg-amber-500")} style={{ width: `${pct}%` }} />
    </div>
  )
}

function JourneyStrip({ journey, onOpen }: { journey: Journey; onOpen: () => void }) {
  return (
    <div className="grid gap-2 rounded-lg border bg-muted/30 p-3">
      <div className="flex flex-wrap items-center gap-2"><JourneyState journey={journey} /><strong className="text-sm">{journey.title}</strong></div>
      <JourneyBar journey={journey} />
      <Button size="sm" variant="ghost" className="justify-self-start" onClick={onOpen}>Open journey</Button>
    </div>
  )
}

function JourneyCard({ journey, onOpen }: { journey: Journey; onOpen: () => void }) {
  const checks = journey.history.length
  return (
    <article className={cn("grid gap-2.5 rounded-xl border p-4", journey.status === "closed" && "border-emerald-200 dark:border-emerald-900")}>
      <div className="flex flex-wrap items-center gap-2"><JourneyState journey={journey} /><strong className="text-sm">{journey.title}</strong></div>
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <PlatformLogo name={journey.platform} className="size-3.5" />
        {journey.skills.join(", ")} · {checks ? `${checks} check-in${checks === 1 ? "" : "s"}` : `started ${timeAgo(journey.started)}`}
      </p>
      <JourneyBar journey={journey} />
      <div className="flex gap-2">
        <Button size="sm" variant="outline" onClick={onOpen}>Open</Button>
        {journey.status !== "closed" && !journey.checking && <Button size="sm" onClick={() => { runCheckIn(journey.id); onOpen() }}>Check in</Button>}
      </div>
    </article>
  )
}

function Plan({ plan, skills, journeys, onOpen }: { plan: ReturnType<typeof buildPlan>; skills: { name: string; tier: Tier }[]; journeys: Journey[]; onOpen: (key: string) => void }) {
  if (!plan.gaps.length) return <p className="text-sm text-muted-foreground">No gaps to close against this job. Keep your evidence and documentation current.</p>
  const buildItems = plan.items.filter((item) => item.kind === "build")
  const competitionItems = plan.items.filter((item) => item.kind === "competition")
  const covered = new Set(plan.items.flatMap((item) => item.skills))
  const uncovered = plan.gaps.filter((skill) => !covered.has(skill.name))
  const card = (item: PlanItem) => {
    const journey = journeys.find((entry) => entry.key === item.key)
    return (
      <article key={item.key} className={cn("flex h-full flex-col gap-2.5 rounded-xl border bg-background p-4", journey?.status === "closed" && "border-emerald-300 dark:border-emerald-900", journey && journey.status !== "closed" && "border-amber-300 dark:border-amber-900")}>
        <p className="flex items-center gap-1.5 text-xs font-medium"><PlatformLogo name={item.platform} className="size-3.5" />{item.platform}</p>
        <h3 className="leading-snug font-semibold">{item.title}</h3>
        <p className="text-sm text-muted-foreground">{item.description}</p>
        <Impact item={item} skills={skills} />
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Clock className="size-3.5" />{item.duration} · {item.criteria.length} acceptance criteria</p>
        <div className="mt-auto flex items-center justify-end gap-2 pt-1">
          {journey && <JourneyState journey={journey} />}
          <Button size="sm" variant={journey ? "outline" : "default"} onClick={() => onOpen(item.key)}>{journey ? "View journey" : "Details"}</Button>
        </div>
      </article>
    )
  }
  return (
    <>
      {buildItems.length > 0 ? (
        <Collapsible open title={<>Build-based journeys <span className="font-normal text-muted-foreground">{buildItems.length}</span></>}>
          <Clamp items={buildItems.map(card)} limit={4} noun="suggestions" className="grid gap-3 md:grid-cols-2" />
        </Collapsible>
      ) : plan.buildData && !plan.hasBuild ? (
        <p className="text-sm text-muted-foreground">Build-based journeys need a linked GitHub or GitLab account. <a href="#profile" className="text-cyan-700 hover:underline dark:text-[#58a6ff]">Link one</a>.</p>
      ) : null}
      {competitionItems.length > 0 ? (
        <Collapsible open={!buildItems.length} title={<>Competitions <span className="font-normal text-muted-foreground">{competitionItems.length}</span></>}>
          <p className="text-xs text-muted-foreground">Only competitions that keep submissions open, so your result can be read back.</p>
          <Clamp items={competitionItems.map(card)} limit={4} noun="suggestions" className="grid gap-3 md:grid-cols-2" />
        </Collapsible>
      ) : plan.competitionData && !plan.hasCompetition ? (
        <p className="text-sm text-muted-foreground">Competitions appear when you link Kaggle or CTFtime. <a href="#profile" className="text-cyan-700 hover:underline dark:text-[#58a6ff]">Link one</a>.</p>
      ) : null}
      {uncovered.length > 0 && (
        <section className="grid gap-2 rounded-lg border border-dashed p-3.5">
          <Eyebrow>Gaps still needing a route</Eyebrow>
          <ul className="grid gap-1 text-sm">
            {uncovered.map((skill) => (
              <li key={skill.name} className="flex flex-wrap justify-between gap-2">
                <strong className="font-medium">{skill.name}</strong>
                <span className="text-xs text-muted-foreground">{!plan.hasBuild ? "Needs a linked GitHub or GitLab account." : "No suggestion covers this yet."}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}

// ---- Opportunities ---------------------------------------------------------------------------------------------

function Opportunities({ result, location, onLocation }: { result: DemoResult; location: string; onLocation: (value: string) => void }) {
  const near = (text: string, remote?: boolean) => location === "all" || new RegExp(`${location}|remote`, "i").test(text || "") || remote
  const jobs = result.jobs.filter((job) => near(job.location, job.remote))
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <div className="grid gap-1.5">
          <CardTitle>Opportunities</CardTitle>
          <CardDescription>Jobs that fit you today</CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <Label htmlFor="analysisLocation" className="font-normal text-muted-foreground">Near</Label>
          <Select value={location} onValueChange={onLocation}>
            <SelectTrigger id="analysisLocation" className="w-52"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Anywhere in Malaysia</SelectItem>
              {[...MOCK.states, "Online"].map((state) => <SelectItem key={state} value={state}>{state}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </CardHeader>
      <CardContent>
        {jobs.length ? (
          <Clamp items={jobs.map((job) => <JobCard key={job.title + job.company} job={job} badge={<TierBadge tier={job.tier} label={JOB_TIERS[job.tier]} className="self-start" />} />)} limit={4} noun="jobs" className="grid gap-4 md:grid-cols-2" />
        ) : (
          <p className="text-sm text-muted-foreground">{result.jobs.length ? `No matching jobs near ${location}. Try another location.` : "No live job postings right now."}</p>
        )}
      </CardContent>
    </Card>
  )
}

// ---- Dialogs ---------------------------------------------------------------------------------------------------

function DetailDialog({ detail, onDetail, shown, session, sessionId, journeys }: {
  detail: Detail | null
  onDetail: (detail: Detail | null) => void
  shown: Shown | null
  session: Account | null
  sessionId: string | null
  journeys: Journey[]
}) {
  const plan = shown ? buildPlan(shown.result, new Set(Object.keys(session?.linked || {}))) : null
  let title = ""
  let body: ReactNode = null
  if (detail?.kind === "plan" && plan && shown) {
    const item = plan.items.find((entry) => entry.key === detail.key)
    if (item) {
      title = item.title
      body = <PlanDetail item={item} skills={shown.result.skills} onStart={() => {
        if (!session) return toast("Log in to start a journey.")
        if (!sessionId) return toast("Run the analysis first; journeys are saved with the session.")
        const id = startJourney(item, sessionId, shown.result.skills)
        if (id) onDetail({ kind: "journey", id })
      }} onClose={() => onDetail(null)} />
    }
  } else if (detail?.kind === "journey") {
    const journey = journeys.find((entry) => entry.id === detail.id)
    if (journey && shown) {
      title = journey.title
      body = <JourneyDetail journey={journey} session={session} skills={shown.result.skills} onCancelled={() => onDetail(null)} />
    }
  }
  return (
    <Dialog open={!!body} onOpenChange={(open) => !open && onDetail(null)}>
      <DialogContent className="max-h-[90svh] gap-4 overflow-y-auto p-6 sm:max-w-2xl">
        <DialogHeader className="pr-6">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="sr-only">Details</DialogDescription>
        </DialogHeader>
        {body}
      </DialogContent>
    </Dialog>
  )
}

function CriterionLine({ criterion, children }: { criterion: Criterion; children?: ReactNode }) {
  const check = CHECK_TYPES[criterion.check]
  return (
    <>
      <span
        title={check.title}
        className={cn(
          "shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide uppercase",
          criterion.check === "static" && "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300",
          criterion.check === "runtime" && "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300",
          criterion.check === "result" && "bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300",
        )}
      >
        {check.label}
      </span>
      <span className="grid flex-1 gap-0.5">
        <span>{criterion.text}</span>
        {children}
      </span>
    </>
  )
}

function PlanDetail({ item, skills, onStart, onClose }: { item: PlanItem; skills: { name: string; tier: Tier }[]; onStart: () => void; onClose: () => void }) {
  const verification = item.kind === "build"
    ? "Each check-in reads the repository you choose, flags forks, checks author and commit history, then runs the static checks. Runtime checks need a one-shot isolated VM (Phase 2), so this demo simulates them."
    : "Each check-in reads the stored score or result from your linked account, never a self-report. Kaggle late submissions keep a score but no rank, so the score is compared with the final leaderboard."
  return (
    <div className="grid gap-4 text-sm">
      <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground uppercase">{item.kindLabel} · <PlatformLogo name={item.platform} className="size-3.5" />{item.platform}</p>
      <p>{item.description}</p>
      <div className="grid gap-2"><Eyebrow>What passing it does to your gaps</Eyebrow><Impact item={item} skills={skills} /></div>
      {item.proof && (
        <div className="rounded-lg border border-emerald-100 bg-emerald-50/60 p-3 dark:border-emerald-900 dark:bg-emerald-950/40">
          <Eyebrow className="mb-1 text-emerald-700 dark:text-emerald-300">What an employer can check</Eyebrow>
          {item.proof}
        </div>
      )}
      <div className="grid gap-2">
        <Eyebrow>Acceptance criteria, fixed now <span className="font-normal normal-case">· {criteriaSummary(item.criteria)}</span></Eyebrow>
        <ul className="grid max-h-64 gap-1.5 overflow-y-auto">
          {item.criteria.map((criterion) => <li key={criterion.text} className="flex items-start gap-2"><CriterionLine criterion={criterion} /></li>)}
        </ul>
      </div>
      <p className="text-xs text-muted-foreground">{verification}</p>
      <p className="text-xs text-muted-foreground">Estimated effort: {item.duration}{item.difficulty ? ` · ${item.difficulty}` : ""}.</p>
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>Not now</Button>
        <Button onClick={onStart}>Start journey</Button>
      </div>
    </div>
  )
}

function JourneyDetail({ journey, session, skills, onCancelled }: { journey: Journey; session: Account | null; skills: { name: string; tier: Tier }[]; onCancelled: () => void }) {
  const [repo, setRepo] = useState(journey.submissionUrl)
  const running = Boolean(journey.checking)
  const criteria = journey.criteria
  const checked = new Set(journey.checked)
  const unmet = new Set(journey.failed)
  const last = journey.lastCheck
  const fresh = new Set(last?.newly || [])
  const history = journey.history
  const { done } = journeyProgress(journey)
  const hasRuntime = criteria.some((criterion) => criterion.check === "runtime")
  const log = running ? journey.liveLog || [] : last?.log || []

  const rowState = (index: number) => {
    if (running) {
      const live = journey.liveRows?.[index]
      if (!live) return { cls: "", tag: null as ReactNode, note: null as ReactNode }
      return {
        cls: live.ok ? "text-foreground" : "text-muted-foreground",
        tag: live.newly ? <NewTag /> : null,
        note: live.reason ? <Reason text={live.reason} /> : live.simulated ? <Sim /> : null,
        ok: live.ok,
      }
    }
    const simulated = criteria[index].check === "runtime" && checked.has(index)
    return {
      cls: checked.has(index) ? "text-foreground" : "text-muted-foreground",
      tag: fresh.has(index) ? <NewTag /> : null,
      note: unmet.has(index) && last?.reasons?.[index] ? <Reason text={last.reasons[index]!} /> : simulated ? <Sim /> : null,
      ok: checked.has(index),
    }
  }

  return (
    <div className="grid gap-4 text-sm">
      <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground uppercase">
        {journey.kind === "build" ? "Build-based journey" : "Competition"} · <PlatformLogo name={journey.platform} className="size-3.5" />{journey.platform}
      </p>
      <p className="text-xs text-muted-foreground">Started {dateTime(journey.started)}</p>
      <Impact item={journey} skills={skills} />
      <JourneyBar journey={journey} />
      {last && !running && (
        <p className={cn("rounded-lg p-3", last.passed ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300" : "bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200")}>
          {last.passed
            ? `All ${criteria.length} criteria met. ${journey.skills.join(", ")} moved up.${hasRuntime ? " Runtime checks were simulated: they need the Phase 2 VM." : ""}`
            : `Check-in ${history.length}: ${done} of ${criteria.length} met${history.length > 1 ? ` (+${fresh.size} since the last check-in)` : ""}. Push more work, then check in again.`}
        </p>
      )}
      {journey.status !== "closed" && (
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={running} onClick={() => runCheckIn(journey.id)}>
            {running ? <><Loader2 className="animate-spin" /> Checking…</> : history.length ? "Check in again" : "Run first check-in"}
          </Button>
          {!running && <span className="text-xs text-muted-foreground">Each check-in re-reads your work. Met criteria stay met while they keep passing.</span>}
        </div>
      )}
      {journey.kind === "build" && (
        <div className="grid gap-1.5">
          <Label htmlFor="journeyRepo">Repository to check</Label>
          <Input
            id="journeyRepo"
            type="url"
            spellCheck={false}
            value={repo}
            disabled={running || journey.status === "closed"}
            onChange={(e) => setRepo(e.target.value)}
            onBlur={() => {
              if (repo.trim() === journey.submissionUrl) return
              if (!setJourneyRepo(journey.id, repo.trim())) setRepo(journey.submissionUrl)
              else setRepo(getState().session?.journeys.find((entry) => entry.id === journey.id)?.submissionUrl ?? repo)
            }}
          />
          <p className="text-xs text-muted-foreground">A repo you own on {journey.platform}, not a fork. Check-in only reads it.</p>
        </div>
      )}
      {(journey.kind === "build" || journey.platform === "Kaggle") && (
        <Section title="Secrets for check-ins" aside={secretVault.get(`journey:${journey.id}`)?.size ? `${secretVault.get(`journey:${journey.id}`)!.size} set` : "none"}>
          <p className="text-xs text-muted-foreground">
            {journey.kind === "build"
              ? "If your project needs keys to build or run (an API key, a database URL), add them so the check-in can run it."
              : "Add your Kaggle API token if your submissions are private, so the check-in can read your stored score."}{" "}
            {SECRET_SAFETY}
          </p>
          <SecretsEditor
            scope={`journey:${journey.id}`}
            disabled={running || journey.status === "closed"}
            suggestions={journey.platform === "Kaggle" ? ["KAGGLE_API_TOKEN"] : [...new Set(criteria.flatMap((criterion) => criterion.text.match(/\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/g) || []))]}
          />
        </Section>
      )}
      <Section title="Acceptance criteria" aside={criteriaSummary(criteria)} open>
        <ul className="grid max-h-72 gap-1.5 overflow-y-auto">
          {criteria.map((criterion, index) => {
            const state = rowState(index)
            return (
              <li key={criterion.text} className={cn("flex items-start gap-2", state.cls)}>
                <span className="mt-0.5 w-4 shrink-0 text-center">{state.ok ? <Check className="size-4 text-emerald-600 dark:text-emerald-400" /> : state.note ? "·" : ""}</span>
                <CriterionLine criterion={criterion}>{state.note}</CriterionLine>
                {state.tag}
              </li>
            )
          })}
        </ul>
      </Section>
      <Section title="Integrity checks" aside="every check-in" open={!history.length}>
        <ul className="grid gap-1.5">
          {integrityChecks(session, journey).map((check) => (
            <li key={check.label} className="flex items-start gap-2">
              <span className="mt-0.5 w-4 shrink-0">{running || history.length ? <Check className="size-4 text-emerald-600 dark:text-emerald-400" /> : null}</span>
              <span><strong className="font-medium">{check.label}</strong> <span className="text-xs text-muted-foreground">{check.detail}</span></span>
            </li>
          ))}
        </ul>
      </Section>
      {history.length > 0 && (
        <Section title="Check-in history" aside={String(history.length)}>
          <ol className="grid gap-1">
            {[...history].reverse().map((entry, index) => (
              <li key={entry.at} className="flex flex-wrap items-center gap-3 text-xs">
                <strong className="text-sm">Check-in {history.length - index}</strong>
                <span className="text-muted-foreground">{dateTime(entry.at)}</span>
                <span>{entry.passed}/{entry.total} met{entry.newly ? <span className="ml-1 font-semibold text-emerald-600 dark:text-emerald-400">+{entry.newly}</span> : null}</span>
              </li>
            ))}
          </ol>
        </Section>
      )}
      {log.length > 0 && (
        <Section title="Checker log" open={running}>
          <pre className="min-w-0 max-w-full max-h-60 overflow-auto rounded-md bg-zinc-950 p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-zinc-100 dark:border dark:bg-[#010409]"><code>{log.join("\n")}</code></pre>
        </Section>
      )}
      {journey.kind === "build" && (
        <>
          <Section title="Diff read at check-in">
            <pre className="min-w-0 max-w-full max-h-60 overflow-auto rounded-md bg-zinc-950 p-3 font-mono text-[11px] leading-relaxed text-zinc-100 dark:border dark:bg-[#010409]"><code>{journey.diff || "No diff captured yet."}</code></pre>
          </Section>
          <Section title="Test environment script">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="flex-1 text-xs text-muted-foreground">Reproduces the check-in environment. Inspect it first, and run it only in a disposable VM or container.</p>
              <Button size="sm" variant="outline" onClick={() => downloadProvisioningScript(journey)}>Download script</Button>
            </div>
          </Section>
        </>
      )}
      {!running && (
        <div className="flex justify-end border-t pt-3">
          <Button size="sm" variant="ghost" className="text-rose-600 dark:text-rose-400" onClick={async () => (await cancelJourney(journey.id)) && onCancelled()}>Cancel journey</Button>
        </div>
      )}
    </div>
  )
}

const NewTag = () => <span className="shrink-0 rounded bg-emerald-100 px-1.5 text-[10px] font-semibold text-emerald-800 uppercase dark:bg-emerald-950 dark:text-emerald-300">New</span>
const Reason = ({ text }: { text: string }) => <span className="text-xs text-rose-600 dark:text-rose-400">Not met yet: {text}</span>
const Sim = () => <span className="text-xs text-violet-600 dark:text-violet-400">Simulated: needs the Phase 2 VM</span>

function Section({ title, aside, open, children }: { title: string; aside?: string; open?: boolean; children: ReactNode }) {
  return (
    <Collapsible open={open} title={<Eyebrow>{title}</Eyebrow>} aside={aside}>
      {children}
    </Collapsible>
  )
}


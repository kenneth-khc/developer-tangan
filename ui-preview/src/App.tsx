// Design preview of frontend/index.html rebuilt with shadcn/ui + Magic UI. Uses the backend when it answers on :8000,
// otherwise bundled seed data and a browser-side mock analysis (src/lib/mock.ts).
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react"
import {
  ArrowUpRight,
  Moon,
  Sun,
  CalendarDays,
  Check,
  CircleDashed,
  Clock,
  FileText,
  Info,
  Loader2,
  Sparkles,
  TriangleAlert,
  Upload,
  X,
} from "lucide-react"

import { api, type AnalysisStatus, type AssessmentResult, type EventItem, type Evidence, type Job, type Project, type StaticData, type Tier } from "@/lib/api"
import { dateLabel, today } from "@/lib/format"
import { MOCK_STATIC, runMockAnalysis, type MockInput } from "@/lib/mock"
import { cn } from "@/lib/utils"
import { Contribute } from "@/views/Contribute"
import { Explore } from "@/views/Explore"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Progress } from "@/components/ui/progress"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { AnimatedShinyText } from "@/components/ui/animated-shiny-text"
import { BlurFade } from "@/components/ui/blur-fade"
import { GlyphMatrix } from "@/components/ui/glyph-matrix"
import { MagicCard } from "@/components/ui/magic-card"
import { NumberTicker } from "@/components/ui/number-ticker"
import { ShimmerButton } from "@/components/ui/shimmer-button"

const TIERS: Record<Tier, { label: string; badge: string; bar: string; text: string }> = {
  3: { label: "Strong evidence", badge: "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 ring-emerald-600/20 dark:ring-emerald-400/30", bar: "bg-emerald-500", text: "text-emerald-600 dark:text-emerald-400" },
  2: { label: "Partial evidence", badge: "bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 ring-amber-600/20 dark:ring-amber-400/30", bar: "bg-amber-500", text: "text-amber-600 dark:text-amber-400" },
  1: { label: "Evidence gap", badge: "bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 ring-rose-600/20 dark:ring-rose-400/30", bar: "bg-rose-500", text: "text-rose-600 dark:text-rose-400" },
}
const JOB_TIERS: Record<Tier, string> = { 3: "Ready to apply", 2: "Nearly ready", 1: "Stretch role" }
const SENIORITY = {
  entry: { label: "Entry-level role", note: "Close the gaps to move every requirement up a tier." },
  mid: { label: "Mid-level role", note: "Mid-level roles expect real, non-trivial use beyond tutorials." },
  senior: { label: "Senior / specialized role", note: "Senior roles expect production depth and ownership." },
}
const EVIDENCE_KINDS: Record<string, string> = { code: "Code", config: "Config", repo: "README", profile: "Profile", notebook: "Notebook", resume: "Resume" }
const CODE_KINDS = new Set(["code", "config"])
const PLATFORM_LOGOS: Record<string, string> = {
  GitHub: "github.svg", GitLab: "gitlab.svg", CTFtime: "ctftime.png", Kaggle: "kaggle.svg", "Hugging Face": "huggingface.svg",
  "itch.io": "itchdotio.svg", Credly: "credly.svg", LeetCode: "leetcode.svg", Devpost: "devpost.svg",
  "Stack Overflow": "stackoverflow.svg", Codeforces: "codeforces.svg",
}
// Near-black logos (GitHub #181717, Devpost #003E54) disappear on a dark page: in dark mode they're drawn in white,
// as GitHub shows its own mark on its dark theme.
const DARK_LOGOS = new Set(["GitHub", "Devpost"])
const RESUME_MAX_BYTES = 5 * 1024 * 1024

const safeUrl = (url: string) => (/^https?:\/\//i.test(url || "") ? url : "")

function profileHost(value: string): string | null {
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`)
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return null
    return url.hostname
  } catch {
    return null
  }
}
const onHost = (hostname: string, host: string) => hostname === host || hostname.endsWith(`.${host}`)

// ---------------------------------------------------------------------------------------------------------------

type Theme = "light" | "dark"

function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => (document.documentElement.classList.contains("dark") ? "dark" : "light"))
  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark")
    document.documentElement.style.colorScheme = theme
  }, [theme])
  const toggle = () =>
    setTheme((current) => {
      const next = current === "dark" ? "light" : "dark"
      localStorage.setItem("theme", next)
      return next
    })
  return [theme, toggle]
}

const API_MODE_KEY = "api-mode"

export type Route = "analyze" | "explore" | "contribute" | "rewards"
const ROUTES: Route[] = ["analyze", "explore", "contribute"]
const routeOf = (): Route => {
  const hash = location.hash.slice(1)
  return ROUTES.includes(hash as Route) || hash === "rewards" ? (hash as Route) : "analyze"
}

function useRoute(): Route {
  const [route, setRoute] = useState(routeOf)
  useEffect(() => {
    const sync = () => {
      setRoute(routeOf())
      window.scrollTo({ top: 0, behavior: "instant" })
    }
    window.addEventListener("hashchange", sync)
    return () => window.removeEventListener("hashchange", sync)
  }, [])
  return route
}

const HEROES: Record<Route, { badge: string; title: string; text: string }> = {
  analyze: {
    badge: "Evidence-based upskilling for Malaysian developers",
    title: "See yourself the way employers do.",
    text: "Paste your public profiles and the job you want — we map your evidence to every requirement and rate it in three tiers.",
  },
  explore: {
    badge: "Malaysia's tech landscape",
    title: "Explore where tech is growing.",
    text: "Compare demand across niches, then find events, communities and institutions near you before committing to a goal.",
  },
  contribute: {
    badge: "Community-powered event feed",
    title: "Share events, earn rewards.",
    text: "Report Malaysian tech events, follow their validation, and redeem points for partner vouchers and badges.",
  },
  rewards: {
    badge: "A thank you for building the community",
    title: "Quality rewards",
    text: "Redeem your contribution points for partner perks and community recognition.",
  },
}

export default function App() {
  const [theme, toggleTheme] = useTheme()
  const route = useRoute()
  const [data, setData] = useState<StaticData | null>(null)
  const [reachable, setReachable] = useState(false)
  const [preferLive, setPreferLive] = useState(() => localStorage.getItem(API_MODE_KEY) !== "sample")
  const [probing, setProbing] = useState(false)
  const live = reachable && preferLive
  const [events, setEvents] = useState<EventItem[]>([])
  const [toast, setToast] = useState<{ id: number; message: string } | null>(null)
  const [contributorLoggedIn, setContributorLoggedIn] = useState(false)
  useEffect(() => {
    const use = (loaded: StaticData, isReachable: boolean) => {
      setData(loaded)
      setReachable(isReachable)
      setEvents(loaded.events)
    }
    api.getStatic().then((loaded) => use(loaded, true)).catch(() => use(MOCK_STATIC, false))
  }, [])
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 3200)
    return () => clearTimeout(timer)
  }, [toast])
  const notify = (message: string) => setToast({ id: Date.now(), message })

  function setApiMode(mode: "live" | "sample") {
    localStorage.setItem(API_MODE_KEY, mode)
    setPreferLive(mode === "live")
  }
  // Re-checks the backend on every switch to live, so starting it after the page loaded still works.
  async function toggleApi() {
    if (live) {
      setApiMode("sample")
      return notify("Live API off. Analyses now run in your browser on sample data.")
    }
    setProbing(true)
    try {
      await api.getStatic()
      setReachable(true)
      setApiMode("live")
      notify("Live API on. Analyses now use the backend.")
    } catch {
      setReachable(false)
      notify("The backend isn't reachable, so the app stays on sample data.")
    } finally {
      setProbing(false)
    }
  }

  return (
    <div className="min-h-svh overflow-x-clip bg-background text-foreground">
      <Header
        theme={theme}
        route={route}
        onToggleTheme={toggleTheme}
        live={live}
        apiBusy={!data || probing}
        onToggleApi={() => void toggleApi()}
        contributorLoggedIn={contributorLoggedIn}
      />
      <main className="mx-auto max-w-5xl px-5 pb-24">
        <Hero key={route} theme={theme} {...HEROES[route]} />
        {data && !reachable && (
          <Alert className="mb-6">
            <Info />
            <AlertTitle>Running offline with sample data</AlertTitle>
            <AlertDescription>
              The backend isn't reachable, so analyses, events and rewards use built-in demo data. For live analyses, start it from{" "}
              <code className="font-mono text-xs">backend/</code> with <code className="font-mono text-xs">uv run uvicorn app.main:app</code>,
              then turn on Live API in the top bar.
            </AlertDescription>
          </Alert>
        )}
        {data && reachable && !preferLive && route === "analyze" && (
          <Alert className="mb-6">
            <Info />
            <AlertTitle>Live API is off</AlertTitle>
            <AlertDescription>
              Analyses run in your browser on built-in sample data. Turn on Live API in the top bar to analyze with the backend.
            </AlertDescription>
          </Alert>
        )}
        {data && (
          <>
            <div hidden={route !== "analyze"}><Analyze data={data} live={live} events={events} /></div>
            <div hidden={route !== "explore"}><Explore data={data} events={events} /></div>
            <div hidden={route !== "contribute" && route !== "rewards"}>
              <Contribute data={data} events={events} onPublish={(event) => setEvents((list) => [...list, event])} notify={notify} showingRewards={route === "rewards"} onLoginChange={setContributorLoggedIn} />
            </div>
          </>
        )}
      </main>
      {toast && (
        <div
          key={toast.id}
          role="status"
          aria-live="polite"
          className="fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-lg border bg-popover px-4 py-2.5 text-sm text-popover-foreground shadow-lg animate-in fade-in slide-in-from-bottom-2"
        >
          {toast.message}
        </div>
      )}
    </div>
  )
}

function Header({
  theme,
  route,
  onToggleTheme,
  live,
  apiBusy,
  onToggleApi,
  contributorLoggedIn,
}: {
  theme: Theme
  route: Route
  onToggleTheme: () => void
  live: boolean
  apiBusy: boolean
  onToggleApi: () => void
  contributorLoggedIn: boolean
}) {
  return (
    <header className="sticky top-0 z-20 border-b bg-background/80 backdrop-blur-md dark:bg-[#010409]/85">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3">
        <a href="#analyze" className="mr-auto text-[17px] tracking-tight">
          Developer<b className="bg-gradient-to-r from-cyan-700 to-cyan-500 dark:from-[#79c0ff] dark:to-[#58a6ff] bg-clip-text text-transparent">Tangan</b>
        </a>
        <nav className="order-last flex w-full gap-1 rounded-lg bg-muted p-1 text-sm sm:order-none sm:w-auto">
          {ROUTES.map((name) => (
            <a
              key={name}
              href={`#${name}`}
              aria-current={route === name ? "page" : undefined}
              className={cn(
                "flex-1 rounded-md px-3 py-1 text-center capitalize sm:flex-none",
                route === name ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {name}
            </a>
          ))}
        </nav>
        <Button
          variant="outline"
          size="sm"
          onClick={onToggleApi}
          disabled={apiBusy}
          aria-pressed={live}
          title={live ? "Using the live API. Click to use sample data." : "Using sample data. Click to use the live API."}
        >
          <span
            aria-hidden
            className={cn("size-2 rounded-full", live ? "bg-emerald-500" : "bg-muted-foreground/40", apiBusy && "animate-pulse")}
          />
          Live API
        </Button>
        <Button
          asChild
          variant="outline"
          size="sm"
          className={contributorLoggedIn ? "" : "hidden"}
        >
          <a href="#rewards" aria-current={route === "rewards" ? "page" : undefined}>Quality rewards</a>
        </Button>
        <Button
          variant="ghost"
          size="icon"
          onClick={onToggleTheme}
          aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          title={theme === "dark" ? "Light mode" : "Dark mode"}
        >
          {theme === "dark" ? <Sun /> : <Moon />}
        </Button>
      </div>
    </header>
  )
}

function Hero({ theme, badge, title, text }: { theme: Theme; badge: string; title: string; text: string }) {
  return (
    <section className="relative isolate mb-8 pt-14 pb-10">
      {/* full window width, while the hero text stays in the content column */}
      <div className="absolute inset-y-0 left-1/2 -z-10 w-screen -translate-x-1/2">
        <GlyphMatrix
          glyphs="01·•+*/\<>="
          cellSize={14}
          mutationRate={0.04}
          interval={90}
          fadeBottom={0.6}
          color={theme === "dark" ? "#8b949e" : "#6B7280"}
        />
      </div>
      <BlurFade delay={0.05} inView>
        <div className="mb-4 inline-flex rounded-full border bg-background/70 px-3 py-1 text-xs">
          <AnimatedShinyText className="inline-flex items-center gap-1.5">
            <Sparkles className="size-3.5" /> {badge}
          </AnimatedShinyText>
        </div>
      </BlurFade>
      <BlurFade delay={0.12} inView>
        <h1 className="max-w-2xl text-4xl font-semibold tracking-tight sm:text-5xl">{title}</h1>
      </BlurFade>
      <BlurFade delay={0.2} inView>
        <p className="mt-4 max-w-xl text-muted-foreground">{text}</p>
      </BlurFade>
    </section>
  )
}

// ---- Analyze: form + platforms, progress, results ------------------------------------------------------------

function Analyze({ data, live, events }: { data: StaticData; live: boolean; events: EventItem[] }) {
  const [profiles, setProfiles] = useState("")
  const [job, setJob] = useState("")
  const [location, setLocation] = useState("all")
  const [resume, setResume] = useState<File | null>(null)
  const [error, setError] = useState("")
  const [status, setStatus] = useState<AnalysisStatus | null>(null)
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<{ data: AssessmentResult; warnings: string[]; mock: boolean } | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const resultsRef = useRef<HTMLDivElement>(null)

  const lines = profiles.split("\n").map((line) => line.trim()).filter(Boolean)
  const recognize = (line: string) => {
    const host = profileHost(line)
    return host ? data.platforms.find((p) => onHost(host, p.host)) ?? null : null
  }
  const retired = (line: string) => {
    const host = profileHost(line)
    return host ? data.retired_platforms.find((p) => p.hosts.some((h) => onHost(host, h))) ?? null : null
  }
  const detected = [...new Set(lines.map(recognize).filter(Boolean).map((p) => p!.name))]
  const retiredHits = [...new Map(lines.map(retired).filter(Boolean).map((p) => [p!.name, p!])).values()]
  const unrecognized = lines.filter((line) => !recognize(line) && !retired(line)).length

  function pickResume(file: File | undefined) {
    setError("")
    if (!file) return setResume(null)
    if (!/\.(pdf|txt)$/i.test(file.name)) return setError("Your resume must be a PDF or .txt file.")
    if (file.size > RESUME_MAX_BYTES) return setError("Your resume is over 5 MB. Export a smaller PDF and try again.")
    setResume(file)
  }
  function clearResume() {
    setResume(null)
    if (fileInput.current) fileInput.current.value = ""
  }

  async function run(input: MockInput, mock: boolean) {
    setError("")
    setRunning(true)
    setResult(null)
    setStatus(null)
    try {
      let done: AnalysisStatus
      if (mock) {
        done = await runMockAnalysis(input, data.platforms, setStatus)
      } else {
        const form = new FormData()
        form.append("profiles", input.profiles)
        form.append("job", input.job)
        form.append("location", location)
        if (input.resume) form.append("resume", input.resume)
        const { id } = await api.startAnalysis(form)
        done = await api.pollAnalysis(id, setStatus)
      }
      setResult({ data: done.result!, warnings: done.warnings, mock })
      setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setRunning(false)
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!lines.length || unrecognized) {
      return setError("Enter a supported public profile URL on each line. Supported platforms are listed beside the form.")
    }
    if (!job.trim()) return setError("Add a target job or a short description of the role.")
    void run({ profiles, job, resume }, !live)
  }

  function tryExample() {
    setProfiles(data.sample.profiles)
    setJob(data.sample.job)
    clearResume()
    void run({ profiles: data.sample.profiles, job: data.sample.job }, !live)
  }

  return (
    <>
      <div className="grid gap-5 md:grid-cols-[220px_1fr]">
        <BlurFade delay={0.25} inView>
          <Card className="gap-3 py-5 dark:bg-[#161b22]">
            <CardHeader className="px-5">
              <CardTitle className="text-sm">Supported platforms</CardTitle>
            </CardHeader>
            <CardContent className="px-3">
              <ul className="grid grid-cols-2 gap-0.5 md:grid-cols-1">
                {data.platforms.map((platform) => {
                  const on = detected.includes(platform.name)
                  return (
                    <li
                      key={platform.name}
                      className={cn(
                        "flex items-center justify-between rounded-md px-2 py-1.5 text-sm transition-colors",
                        on ? "bg-emerald-50 dark:bg-emerald-950/40 font-medium text-emerald-800 dark:text-emerald-200" : "text-muted-foreground",
                      )}
                    >
                      <span className="flex items-center gap-2.5">
                        <PlatformLogo name={platform.name} />
                        {platform.name}
                      </span>
                      {on && <Check className="size-4 text-emerald-600 dark:text-emerald-400" />}
                    </li>
                  )
                })}
              </ul>
            </CardContent>
          </Card>
        </BlurFade>

        <BlurFade delay={0.3} inView>
          <Card className="relative overflow-hidden">
            <CardContent>
              <form className="grid gap-5" onSubmit={submit}>
                <Field label="Your public profiles" hint="Paste links from any supported platform." htmlFor="profiles">
                  <Textarea
                    id="profiles"
                    rows={4}
                    value={profiles}
                    onChange={(e) => setProfiles(e.target.value)}
                    placeholder="One public profile link per line"
                    className="font-mono text-[13px]"
                  />
                  {(detected.length > 0 || retiredHits.length > 0 || unrecognized > 0) && (
                    <div className="flex flex-wrap gap-1.5 pt-1" aria-live="polite">
                      {detected.map((name) => (
                        <Badge key={name} variant="outline" className="border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300">
                          <Check /> {name}
                        </Badge>
                      ))}
                      {retiredHits.map((p) => (
                        <Badge key={p.name} variant="outline" className="border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300" title={p.message}>
                          {p.name} · can't be read
                        </Badge>
                      ))}
                      {unrecognized > 0 && (
                        <Badge variant="outline" className="border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300">
                          {unrecognized} unrecognized {unrecognized === 1 ? "link" : "links"}
                        </Badge>
                      )}
                    </div>
                  )}
                  {retiredHits.map((p) => (
                    <p key={p.name} className="text-xs text-muted-foreground">{p.message}</p>
                  ))}
                </Field>

                <Field
                  label={<>Resume <span className="font-normal text-muted-foreground">(optional)</span></>}
                  hint="PDF or .txt up to 5 MB; its projects and repo links count as evidence."
                  htmlFor="resume"
                >
                  <input
                    ref={fileInput}
                    id="resume"
                    type="file"
                    accept=".pdf,.txt"
                    className="sr-only"
                    onChange={(e) => pickResume(e.target.files?.[0])}
                  />
                  {resume ? (
                    <div className="flex items-center justify-between rounded-lg border bg-muted/40 px-3 py-2.5 text-sm">
                      <span className="flex min-w-0 items-center gap-2">
                        <FileText className="size-4 shrink-0 text-cyan-700 dark:text-[#58a6ff]" />
                        <span className="truncate">{resume.name}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">{Math.ceil(resume.size / 1024)} KB</span>
                      </span>
                      <Button type="button" variant="ghost" size="icon-sm" onClick={clearResume} disabled={running} aria-label="Remove attached resume">
                        <X />
                      </Button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => fileInput.current?.click()}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault()
                        pickResume(e.dataTransfer.files[0])
                      }}
                      className="flex items-center justify-center gap-2 rounded-lg border border-dashed px-3 py-4 text-sm text-muted-foreground transition-colors hover:border-cyan-300 dark:hover:border-[#388bfd66] hover:bg-cyan-50/40 dark:hover:bg-[#388bfd1a] hover:text-foreground"
                    >
                      <Upload className="size-4" /> Drop your resume here, or <span className="font-medium text-cyan-700 dark:text-[#58a6ff]">browse</span>
                    </button>
                  )}
                </Field>

                <Field label="Target job" htmlFor="job">
                  <Textarea
                    id="job"
                    rows={4}
                    value={job}
                    onChange={(e) => setJob(e.target.value)}
                    placeholder="Paste a job posting link, the requirements text, or describe the role you want."
                  />
                </Field>

                <Field label="Find opportunities near" htmlFor="location">
                  <Select value={location} onValueChange={setLocation}>
                    <SelectTrigger id="location" className="w-full sm:w-72">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All of Malaysia</SelectItem>
                      {data.states.map((state) => (
                        <SelectItem key={state} value={state}>{state}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>

                {error && (
                  <Alert variant="destructive">
                    <TriangleAlert />
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )}

                <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={running}
                    onClick={tryExample}
                  >
                    Try an example
                  </Button>
                  <ShimmerButton
                    type="submit"
                    disabled={running}
                    background="var(--brand-button)"
                    className="h-9 px-5 text-sm font-medium disabled:opacity-60"
                  >
                    {running ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Sparkles className="mr-2 size-4" />}
                    Analyze my fit
                  </ShimmerButton>
                </div>
              </form>
            </CardContent>
          </Card>
        </BlurFade>
      </div>

      {running && <Progressing status={status} />}
      <div ref={resultsRef} className="scroll-mt-20">
        {result && <Results result={result.data} warnings={result.warnings} mock={result.mock} location={location} events={events} />}
      </div>
    </>
  )
}

function Field({ label, hint, htmlFor, children }: { label: ReactNode; hint?: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

function PlatformLogo({ name }: { name: string }) {
  const file = PLATFORM_LOGOS[name]
  if (file) return (
    <img
      src={`/assets/platforms/${file}`}
      alt=""
      width={18}
      height={18}
      loading="lazy"
      className={cn("size-[18px]", DARK_LOGOS.has(name) && "dark:brightness-0 dark:invert")}
    />
  )
  return (
    <span className="grid size-[18px] place-items-center rounded bg-muted text-[9px] font-semibold uppercase" aria-hidden>
      {name.slice(0, 2)}
    </span>
  )
}

function Progressing({ status }: { status: AnalysisStatus | null }) {
  const stages = status?.stages ?? []
  const done = stages.filter((s) => s.state === "done").length
  return (
    <BlurFade inView className="mt-6">
      <Card role="status">
        <CardContent className="grid gap-4">
          <div className="flex items-center justify-between gap-4">
            <p className="flex items-center gap-2 font-medium">
              <Loader2 className="size-4 animate-spin text-cyan-700 dark:text-[#58a6ff]" />
              {status?.stage_label || "Starting analysis…"}
            </p>
            <span className="text-sm text-muted-foreground tabular-nums">{stages.length ? `${done}/${stages.length}` : ""}</span>
          </div>
          <Progress value={stages.length ? (done / stages.length) * 100 : 4} />
          <ol className="grid gap-1.5 text-sm sm:grid-cols-2">
            {stages.map((stage) => (
              <li
                key={stage.key}
                className={cn(
                  "flex items-center gap-2",
                  stage.state === "done" && "text-muted-foreground",
                  stage.state === "pending" && "text-muted-foreground/50",
                  stage.state === "running" && "font-medium",
                )}
              >
                {stage.state === "done" ? (
                  <Check className="size-4 text-emerald-600 dark:text-emerald-400" />
                ) : stage.state === "running" ? (
                  <Loader2 className="size-4 animate-spin text-cyan-700 dark:text-[#58a6ff]" />
                ) : (
                  <CircleDashed className="size-4" />
                )}
                {stage.label}
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>
    </BlurFade>
  )
}

// ---- Results ---------------------------------------------------------------------------------------------------

function Results({ result, warnings, mock, location, events }: { result: AssessmentResult; warnings: string[]; mock: boolean; location: string; events: EventItem[] }) {
  const { skills } = result
  const total = skills.reduce((sum, s) => sum + s.tier, 0)
  const overall: Tier = total >= skills.length * 2.5 ? 3 : total >= skills.length * 1.5 ? 2 : 1
  const counts = ([3, 2, 1] as Tier[]).map((tier) => skills.filter((s) => s.tier === tier).length)
  const level = SENIORITY[result.seniority] ?? SENIORITY.entry

  return (
    <div className="mt-10 grid gap-6">
      {mock && (
        <BlurFade inView>
          <Alert className="border-cyan-200 dark:border-[#388bfd66] bg-cyan-50/60 dark:bg-[#388bfd1a]">
            <Sparkles />
            <AlertTitle>Sample analysis</AlertTitle>
            <AlertDescription>
              Generated in your browser from built-in demo data: no profiles were fetched and no model was run. Evidence comes only from the
              platforms you listed, and job listings are examples.
            </AlertDescription>
          </Alert>
        </BlurFade>
      )}
      {warnings.length > 0 && (
        <BlurFade inView>
          <Alert className="border-amber-200 dark:border-amber-900 bg-amber-50/60 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200">
            <TriangleAlert />
            <AlertTitle>Some sources couldn't be used</AlertTitle>
            <AlertDescription>
              <ul className="list-disc pl-4">{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
            </AlertDescription>
          </Alert>
        </BlurFade>
      )}

      <BlurFade inView>
        <MagicCard className="rounded-xl" gradientColor="var(--brand-glow)" gradientFrom="var(--brand-from)" gradientTo="var(--brand-to)">
          <div className="grid items-center gap-6 p-6 sm:grid-cols-[auto_1fr_auto]">
            <TierRing tier={overall} />
            <div>
              <Badge variant="secondary" className="mb-2">{level.label}</Badge>
              <h2 className="text-2xl font-semibold tracking-tight">{result.title}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{level.note}</p>
            </div>
            <div className="grid grid-cols-3 gap-3 text-center">
              {([3, 2, 1] as Tier[]).map((tier, i) => (
                <div key={tier} className="min-w-20 rounded-lg border bg-background/60 px-3 py-2">
                  <NumberTicker value={counts[i]} className={cn("text-2xl font-semibold tabular-nums", TIERS[tier].text)} />
                  <p className="text-[11px] text-muted-foreground">{["Strong", "Partial", "Gaps"][i]}</p>
                </div>
              ))}
            </div>
          </div>
        </MagicCard>
      </BlurFade>

      <BlurFade inView delay={0.05}>
        <Card>
          <CardHeader>
            <CardTitle>Requirement evidence</CardTitle>
            <CardDescription>Expand a requirement to see how evidence from your public profiles maps to it.</CardDescription>
          </CardHeader>
          <CardContent>
            <Accordion type="multiple" className="rounded-lg border">
              {skills.map((skill, index) => (
                <AccordionItem key={skill.name + index} value={String(index)} className="px-4">
                  <AccordionTrigger className="items-center gap-4 hover:no-underline">
                    <div className="grid min-w-0 flex-1 gap-1 text-left">
                      <span className="font-medium">{skill.name}</span>
                      <span className="line-clamp-1 text-xs font-normal text-muted-foreground">{skill.coverage}</span>
                    </div>
                    <TierBar tier={skill.tier} />
                    <TierBadge tier={skill.tier} />
                  </AccordionTrigger>
                  <AccordionContent className="grid gap-4 pb-5">
                    <Section label="Role requirement">
                      <p className="text-sm">{skill.requirement}</p>
                    </Section>
                    {skill.next_steps.length > 0 && (
                      <div className="rounded-lg border border-cyan-100 dark:border-[#388bfd66] bg-cyan-50/50 dark:bg-[#388bfd1a] p-3.5">
                        <p className="mb-2 text-[11px] font-semibold tracking-wider text-cyan-800 dark:text-[#58a6ff] uppercase">
                          {skill.tier === 3 ? "To go further" : "What to address"}
                        </p>
                        <ul className="grid gap-1.5 text-sm">
                          {skill.next_steps.map((step) => <NextStep key={step} step={step} />)}
                        </ul>
                      </div>
                    )}
                    <Section label="Evidence from public profile">
                      {skill.evidence.length ? (
                        <ol className="grid gap-3">
                          {skill.evidence.map((item) => <EvidenceRow key={item.url + item.label} item={item} />)}
                        </ol>
                      ) : (
                        <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
                          <strong className="text-foreground">No evidence in the profile.</strong> Build an artifact that directly answers this requirement.
                        </p>
                      )}
                    </Section>
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </CardContent>
        </Card>
      </BlurFade>

      <BlurFade inView delay={0.05}>
        <Card>
          <CardContent>
            <Tabs defaultValue="projects">
              <TabsList>
                <TabsTrigger value="projects">Project suggestions</TabsTrigger>
                <TabsTrigger value="events">Events &amp; upskilling</TabsTrigger>
              </TabsList>
              <TabsContent value="projects" className="mt-4">
                <div className="grid gap-4 md:grid-cols-3">
                  {result.projects.map((project) => <ProjectCard key={project.title} project={project} />)}
                </div>
              </TabsContent>
              <TabsContent value="events" className="mt-4 grid gap-6">
                <Upskilling result={result} location={location} events={events} />
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      </BlurFade>

      <BlurFade inView delay={0.05}>
        <Card>
          <CardHeader>
            <CardTitle>Jobs that fit you today</CardTitle>
            <CardDescription>Roles where your current evidence holds up.</CardDescription>
          </CardHeader>
          <CardContent>
            {result.jobs.length ? (
              <div className="grid gap-4 md:grid-cols-3">
                {result.jobs.map((job) => <JobCard key={job.url + job.title} job={job} />)}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">No live job postings right now. See the notes above.</p>
            )}
          </CardContent>
        </Card>
      </BlurFade>
    </div>
  )
}

function TierRing({ tier }: { tier: Tier }) {
  const pct = (tier / 3) * 100
  const color = { 3: "#10b981", 2: "#f59e0b", 1: "#f43f5e" }[tier]
  return (
    <div
      role="img"
      aria-label={`Overall tier: ${TIERS[tier].label}`}
      className="grid size-28 place-items-center rounded-full"
      style={{ background: `conic-gradient(${color} ${pct}%, var(--muted) 0)` }}
    >
      <div className="grid size-[92px] place-items-center rounded-full bg-background px-2 text-center">
        <span className={cn("text-xs leading-tight font-semibold", TIERS[tier].text)}>{TIERS[tier].label}</span>
      </div>
    </div>
  )
}

function TierBar({ tier }: { tier: Tier }) {
  return (
    <span className="hidden gap-1 sm:flex" role="img" aria-label={`Tier ${tier} of 3`}>
      {[1, 2, 3].map((level) => (
        <span key={level} className={cn("h-1.5 w-6 rounded-full", level <= tier ? TIERS[tier].bar : "bg-muted")} />
      ))}
    </span>
  )
}

function TierBadge({ tier, label }: { tier: Tier; label?: string }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset", TIERS[tier].badge)}>
      {label ?? TIERS[tier].label}
    </span>
  )
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-2">
      <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">{label}</p>
      {children}
    </div>
  )
}

function NextStep({ step }: { step: string }) {
  const match = step.match(/^([^:]{3,60}):\s+(.+)$/)
  return (
    <li className="flex gap-2">
      <ArrowUpRight className="mt-0.5 size-4 shrink-0 text-cyan-600 dark:text-[#58a6ff]" />
      <span>{match ? <><strong className="font-semibold">{match[1]}:</strong> {match[2]}</> : step}</span>
    </li>
  )
}

function EvidenceRow({ item }: { item: Evidence }) {
  const kind = EVIDENCE_KINDS[item.kind]
  const tag = kind && kind !== item.source ? `${item.source} · ${kind}` : item.source
  const url = safeUrl(item.url)
  return (
    <li className="grid gap-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge variant="secondary" className="font-normal">{tag}</Badge>
        {url ? (
          <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-cyan-700 dark:text-[#58a6ff] hover:underline">
            {item.label} <ArrowUpRight className="size-3.5" />
          </a>
        ) : (
          <span className="font-medium">{item.label}</span>
        )}
      </div>
      {CODE_KINDS.has(item.kind) ? (
        <pre className="max-h-48 overflow-auto rounded-md bg-zinc-950 p-3 dark:border dark:bg-[#010409] font-mono text-[12px] leading-relaxed text-zinc-100">
          <code>{item.snippet}</code>
        </pre>
      ) : (
        <p className="border-l-2 pl-3 text-sm text-muted-foreground italic">{item.snippet}</p>
      )}
      <p className="text-sm">{item.note}</p>
    </li>
  )
}

function ProjectCard({ project }: { project: Project }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <MagicCard className="h-full rounded-xl" gradientColor="var(--brand-glow)" gradientFrom="var(--brand-from)" gradientTo="var(--brand-to)">
        <div className="flex h-full flex-col gap-3 p-5">
          <p className="text-[11px] font-semibold tracking-wider text-cyan-700 dark:text-[#58a6ff] uppercase">Build your own</p>
          <h3 className="leading-snug font-semibold">{project.title}</h3>
          <p className="text-sm text-muted-foreground">{project.description}</p>
          <div className="flex flex-wrap gap-1.5">
            {project.tags.map((tag) => <Badge key={tag} variant="outline" className="font-normal">{tag}</Badge>)}
          </div>
          <div className="mt-auto flex items-center justify-between pt-2">
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><Clock className="size-3.5" />{project.duration}</span>
            <Button size="sm" variant="outline" onClick={() => setOpen(true)}>View brief</Button>
          </div>
        </div>
      </MagicCard>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="gap-5 p-6 sm:max-w-lg sm:p-8">
          <DialogHeader className="pr-6">
            <DialogTitle>{project.title}</DialogTitle>
            <DialogDescription>{project.description}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap gap-1.5">
            {project.tags.map((tag) => <Badge key={tag} variant="outline" className="font-normal">{tag}</Badge>)}
          </div>
          <ol className="grid gap-2 text-sm">
            {project.steps.map((step, i) => (
              <li key={step} className="flex gap-3">
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-cyan-100 dark:bg-[#388bfd26] text-xs font-semibold text-cyan-800 dark:text-[#58a6ff]">{i + 1}</span>
                <span className="pt-0.5">{step}</span>
              </li>
            ))}
          </ol>
          {project.proof && (
            <div className="rounded-lg border border-emerald-100 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/40 p-3 text-sm">
              <p className="mb-1 text-[11px] font-semibold tracking-wider text-emerald-700 dark:text-emerald-300 uppercase">What this proves</p>
              {project.proof}
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Deliverable: a public repository, a reproducible demo and a short write-up. Estimated effort: {project.duration}.
          </p>
        </DialogContent>
      </Dialog>
    </>
  )
}

function Upskilling({ result, location, events }: { result: AssessmentResult; location: string; events: EventItem[] }) {
  const matching = useMemo(
    () =>
      events
        .filter((e) => e.status === "verified" && e.date >= today())
        .filter((e) => e.niche === result.niche || e.niche === "Cloud / DevOps")
        .filter((e) => location === "all" || e.state === location || e.state === "Online")
        .sort((a, b) => a.date.localeCompare(b.date)),
    [events, result.niche, location],
  )
  return (
    <>
      <Section label={`Events ${location === "all" ? "across Malaysia" : `near ${location}`}`}>
        {matching.length ? (
          <div className="divide-y rounded-lg border">
            {matching.map((event) => (
              <div key={event.id} className="flex items-center justify-between gap-4 p-3.5">
                <div className="grid gap-1">
                  <p className="font-medium">{event.title}</p>
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <CalendarDays className="size-3.5" /> {dateLabel(event.date)} · {event.state} · {event.type}
                  </p>
                </div>
                <Badge variant="secondary">{event.price || "Free"}</Badge>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No matching events. Try another state or niche.</p>
        )}
      </Section>
      <Section label="Online learning">
        <div className="grid gap-4 md:grid-cols-3">
          {result.resources.map((resource) => (
            <div key={resource.title} className="flex flex-col gap-2 rounded-xl border p-4">
              <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">{resource.type}</p>
              <h4 className="font-medium">{resource.title}</h4>
              <p className="text-sm text-muted-foreground">{resource.description}</p>
              <span className="mt-auto flex items-center gap-1.5 pt-1 text-xs text-muted-foreground"><Clock className="size-3.5" />{resource.duration}</span>
            </div>
          ))}
        </div>
      </Section>
    </>
  )
}

function JobCard({ job }: { job: Job }) {
  const [open, setOpen] = useState(false)
  const url = safeUrl(job.url)
  const meta = [job.location, job.schedule, job.remote ? "Remote-friendly" : "", job.posted].filter(Boolean)
  return (
    <>
      <div className="flex flex-col gap-2 rounded-xl border p-4 transition-shadow hover:shadow-md">
        <TierBadge tier={job.tier} label={JOB_TIERS[job.tier]} />
        <h3 className="mt-1 leading-snug font-semibold">{job.title}</h3>
        <p className="text-sm">{job.company}</p>
        <p className="text-xs text-muted-foreground">{job.location}</p>
        <div className="mt-auto flex items-center justify-between pt-2">
          <span className="text-xs">{job.salary}</span>
          <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Details</Button>
        </div>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85svh] gap-5 overflow-y-auto p-6 sm:max-w-2xl sm:p-8">
          <DialogHeader className="pr-6">
            <div><TierBadge tier={job.tier} label={JOB_TIERS[job.tier]} /></div>
            <DialogTitle className="pt-1">{job.title}</DialogTitle>
            <DialogDescription>
              <span className="font-medium text-foreground">{job.company}</span> · {meta.join(" · ")}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap gap-1.5">
            {[job.salary, job.via ? `via ${job.via}` : ""].filter(Boolean).map((fact) => (
              <Badge key={fact} variant="secondary">{fact}</Badge>
            ))}
          </div>
          <JobText text={job.description} />
          {(job.highlights ?? []).map((h) => (
            <Section key={h.title} label={h.title}>
              <ul className="list-disc pl-5 text-sm">{h.items.map((item) => <li key={item}>{item}</li>)}</ul>
            </Section>
          ))}
          {url && (
            <div className="flex justify-end">
              <Button asChild>
                <a href={url} target="_blank" rel="noopener noreferrer">View full posting <ArrowUpRight /></a>
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}

// Cleaned job text (see clean_description): blank lines separate blocks, bullets start with "• ".
function JobText({ text }: { text: string }) {
  const blocks: ReactNode[] = []
  let bullets: string[] = []
  const lines = String(text || "").split("\n").map((l) => l.trim())
  const flush = () => {
    if (bullets.length) blocks.push(<ul key={blocks.length} className="list-disc pl-5">{bullets.map((b) => <li key={b}>{b}</li>)}</ul>)
    bullets = []
  }
  lines.forEach((line, i) => {
    if (!line) return flush()
    if (line.startsWith("• ")) return void bullets.push(line.slice(2))
    flush()
    const field = line.match(/^([A-Z][\w &/-]{1,24}):\s+(.+)$/)
    const next = lines.slice(i + 1).find(Boolean)
    if (field) blocks.push(<p key={blocks.length}><strong>{field[1]}:</strong> {field[2]}</p>)
    else if (next && line.length <= 48 && !/[.!?,;:]$/.test(line)) blocks.push(<h5 key={blocks.length} className="pt-2 font-semibold">{line}</h5>)
    else blocks.push(<p key={blocks.length}>{line}</p>)
  })
  flush()
  return <div className="grid gap-2 text-sm leading-relaxed text-foreground/90">{blocks}</div>
}

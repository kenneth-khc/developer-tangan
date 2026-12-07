// In-memory app state shared by every view, as in the old prototype's app.js: demo accounts, the signed-in session (linked
// accounts, saved analyses, journeys, points, tickets), the public event feed and tab-only secrets. Nothing is saved:
// a reload starts over. Views read it with useStore() and change it with update(), which re-renders them.
import { useSyncExternalStore } from "react"

import type { EventItem } from "@/lib/api"
import { today } from "@/lib/format"
import { MOCK, buildSampleResult, type Contribution, type Criterion, type DemoResult, type Reward } from "@/lib/demo"

export interface SavedAnalysis {
  id: string
  name: string
  created: string
  updated: string
  profiles: string
  job: string
  location: string
  projects: string[]
  resumeName: string
  result: DemoResult
  warnings: string[]
  example: boolean
  /** run by the backend (Live API), not the bundled sample */
  live?: boolean
}
export interface CheckIn {
  at: string
  passed: number
  total: number
  newly: number
}
export interface Journey {
  id: string
  sessionId: string
  key: string
  kind: "build" | "competition"
  platform: string
  title: string
  skill: string
  skills: string[]
  criteria: Criterion[]
  impact: Record<string, number>
  score?: { target: number; top: number } | null
  history: CheckIn[]
  diff: string
  submissionUrl: string
  checked: number[]
  failed: number[]
  status: "active" | "closed"
  started: string
  closedAt?: string | null
  checking?: boolean
  liveLog?: string[]
  /** while a check-in runs: each criterion's result as the checker reaches it */
  liveRows?: Record<number, { ok: boolean; simulated: boolean; newly: boolean; reason: string }>
  lastCheck?: { passed: boolean; at: string; newly: number[]; reasons: (string | null)[]; log: string[] }
}
export interface Account {
  name: string
  email: string
  points: number
  contributions: Contribution[]
  redeemed: (Reward & { code: string })[]
  shares: Set<string>
  linked: Record<string, { handle: string; at: string }>
  analyses: SavedAnalysis[]
  journeys: Journey[]
  joined: string
}

export const DEMO_EMAIL = "aisyah@example.com"
export const DEMO_NAME = "Aisyah Rahman"
export const PROTECTED_ROUTES = new Set(["contribute", "rewards", "profile"])

const state = {
  accounts: new Map<string, Account>(),
  session: null as Account | null,
  events: structuredClone(MOCK.events) as EventItem[],
  /** route to return to after logging in */
  authNext: null as string | null,
  /** the saved analysis open in Analyze */
  activeSessionId: null as string | null,
  /** set when another page asks Analyze to open a saved analysis */
  openSession: null as string | null,
  /** when Analyze sent you to link an account: { platform, handle, opened } */
  linkReturn: null as { platform: string; handle: string; opened: boolean } | null,
  toast: null as { id: number; message: string } | null,
}
/** secrets live only in this tab's memory: scope ("scan" or "journey:<id>") → name → value; never rendered back */
export const secretVault = new Map<string, Map<string, string>>()

let version = 0
const listeners = new Set<() => void>()
const emit = () => {
  version++
  listeners.forEach((listener) => listener())
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The shared state; components using it re-render after every update(). */
export function useStore() {
  useSyncExternalStore(subscribe, () => version)
  return state
}
/** Change the shared state (mutate it in place, as the vanilla app does) and re-render. */
export function update(change?: (current: typeof state) => void) {
  change?.(state)
  emit()
}
export const getState = () => state

let toastTimer: ReturnType<typeof setTimeout> | undefined
export function toast(message: string) {
  clearTimeout(toastTimer)
  update((s) => {
    s.toast = { id: Date.now(), message }
  })
  toastTimer = setTimeout(() => update((s) => void (s.toast = null)), 4000)
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast("Copied.")
  } catch {
    toast(`Copy this code manually: ${text}`)
  }
}

// ---- Accounts --------------------------------------------------------------------------------------------------

let sessionSeq = 1
export const nextSessionId = () => `s${sessionSeq++}`

function seedDemoAnalyses(): SavedAnalysis[] {
  const seeds = [
    { name: "Frontend Developer Intern", days: 9, location: "Penang", projects: ["GitHub:taskboard"], profiles: "https://github.com/aisyah-dev",
      job: "Frontend Developer Intern — Penang\nRequirements: React, TypeScript, accessible UI, responsive CSS and component testing." },
    { name: "Junior Backend Engineer", days: 3, location: "Kuala Lumpur", projects: ["GitHub:booking-api", "GitHub:taskboard"], profiles: "https://github.com/aisyah-dev",
      job: "Junior Backend Engineer — Kuala Lumpur\nRequirements: Node.js REST APIs, PostgreSQL, authentication, Docker and automated tests." },
  ]
  return seeds.map((seed) => {
    const { result, warnings } = buildSampleResult({ ...seed, resume: null })
    const at = new Date(Date.now() - seed.days * 86400000).toISOString()
    return { id: nextSessionId(), name: seed.name, created: at, updated: at, profiles: seed.profiles, job: seed.job, location: seed.location, projects: seed.projects, resumeName: "", result, warnings, example: true }
  })
}

function newAccount(name: string, email: string): Account {
  const account: Account = { name, email, points: 100, contributions: structuredClone(MOCK.contributions), redeemed: [], shares: new Set(), linked: {}, analyses: [], journeys: [], joined: today() }
  if (email.toLowerCase() === DEMO_EMAIL) {
    // The demo account comes with linked accounts, two earlier sessions and a journey in progress, so the whole flow
    // can be tried at once.
    const at = today()
    account.linked = { GitHub: { handle: "aisyah-dev", at }, GitLab: { handle: "aisyah-dev", at }, Kaggle: { handle: "aisyahr", at }, "Hugging Face": { handle: "aisyah-dev", at }, CTFtime: { handle: "aisyah-sec", at } }
    account.analyses = seedDemoAnalyses()
    const project = MOCK.assessments.web.projects[0]
    account.journeys = [{
      id: "j-demo-1",
      sessionId: account.analyses[0].id,
      key: `build:${project.title}`,
      kind: "build",
      platform: "GitHub",
      title: project.title,
      skill: "Accessibility",
      skills: ["Accessibility"],
      criteria: [...project.criteria],
      diff: project.diff,
      submissionUrl: "https://github.com/aisyah-dev/build-an-accessible-community-directory-submission",
      impact: { ...project.impact },
      checked: [0, 1],
      failed: project.criteria.map((_, index) => index).slice(2),
      history: [{ at: new Date(Date.now() - 86400000).toISOString(), passed: 2, total: project.criteria.length, newly: 2 }],
      status: "active",
      started: new Date(Date.now() - 2 * 86400000).toISOString(),
    }]
  }
  return account
}

/** Signs in (creating the demo account on first use). Returns the route to go to next. */
export function login(name: string, email: string) {
  const key = email.toLowerCase()
  let next = "analyze"
  update((s) => {
    if (!s.accounts.has(key)) s.accounts.set(key, newAccount(name, email))
    s.session = s.accounts.get(key)!
    next = s.authNext || "analyze"
    s.authNext = null
  })
  toast(`Signed in as ${state.session!.name}.`)
  return next
}

export function logout() {
  secretVault.clear()
  update((s) => {
    s.session = null
    s.activeSessionId = null
    s.linkReturn = null
  })
  if (PROTECTED_ROUTES.has(location.hash.slice(1))) location.hash = "home"
  toast("Logged out.")
}

/** Opens a saved analysis in Analyze (from the dock, or from another page). */
export function openSavedAnalysis(id: string) {
  update((s) => void (s.openSession = id))
  if (location.hash !== "#analyze") location.hash = "analyze"
}

/** Sends you to log in, then back to `next`. */
export function requireLogin(next: string) {
  update((s) => void (s.authNext = next))
  location.hash = "login"
}

export const publicEvents = (events: EventItem[]) =>
  events.filter((event) => event.status === "verified" && event.date >= today()).sort((a, b) => a.date.localeCompare(b.date))

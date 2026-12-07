// The DeveloperTangan demo: the old vanilla prototype's layout and flow rebuilt with shadcn/ui + Magic UI, running entirely on dummy
// data bundled with the app (src/data/demo.json). The Live API toggle switches the Explore map to live demand and
// supply, and runs your own Analyze sessions on the backend; everything else is demo data.
import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from "react"
import { Menu, Moon, Sparkles, Sun } from "lucide-react"

import { api, type StaticData } from "@/lib/api"
import { MOCK, initials } from "@/lib/demo"
import { PROTECTED_ROUTES, getState, toast, update, useStore } from "@/lib/store"
import { cn } from "@/lib/utils"
import { Avatar, StickerRow } from "@/components/demo-ui"
import { Home } from "@/views/Home"
import logoSplitDark from "@/assets/brand/devtangan_split_dark.svg"
import logoSplitLight from "@/assets/brand/devtangan_split_light.svg"
import { StickerField } from "@/components/landing/StickerField"
import { ConfirmHost } from "@/components/confirm"
import { Button } from "@/components/ui/button"
import { AnimatedShinyText } from "@/components/ui/animated-shiny-text"
import { BlurFade } from "@/components/ui/blur-fade"
import { GlyphMatrix } from "@/components/ui/glyph-matrix"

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

export type Route = "home" | "analyze" | "explore" | "community" | "contribute" | "rewards" | "login" | "profile"
const ROUTES: Route[] = ["analyze", "explore", "community", "contribute", "rewards", "login", "profile"]
// Contribute and Rewards need an account, so they only appear in the top bar once you are signed in
const NAV: Route[] = ["analyze", "explore", "community"]

// Every page but the landing page is its own chunk, so the first visit only downloads what it shows. Once the page
// has loaded, the rest are fetched in the background (see preloadViews), so moving between pages stays instant.
const VIEW_LOADERS = {
  analyze: () => import("@/views/Analyze").then((m) => ({ default: m.Analyze })),
  explore: () => import("@/views/Explore").then((m) => ({ default: m.Explore })),
  community: () => import("@/views/Community").then((m) => ({ default: m.Community })),
  contribute: () => import("@/views/Contribute").then((m) => ({ default: m.Contribute })),
  rewards: () => import("@/views/Rewards").then((m) => ({ default: m.Rewards })),
  login: () => import("@/views/Login").then((m) => ({ default: m.Login })),
  profile: () => import("@/views/Profile").then((m) => ({ default: m.Profile })),
}
const Analyze = lazy(VIEW_LOADERS.analyze)
const Explore = lazy(VIEW_LOADERS.explore)
const Community = lazy(VIEW_LOADERS.community)
const Contribute = lazy(VIEW_LOADERS.contribute)
const Rewards = lazy(VIEW_LOADERS.rewards)
const Login = lazy(VIEW_LOADERS.login)
const Profile = lazy(VIEW_LOADERS.profile)

function preloadViews() {
  const load = () => Object.values(VIEW_LOADERS).forEach((loader) => void loader())
  if ("requestIdleCallback" in window) requestIdleCallback(load, { timeout: 3000 })
  else setTimeout(load, 1500)
}

// Anything unknown (including no hash) opens the landing page, as in the old prototype. Pages that need an account send you
// to log in first (and back afterwards); the login page sends you on when you're already signed in.
const routeOf = (): Route => {
  const hash = location.hash.slice(1) as Route
  const route = ROUTES.includes(hash) ? hash : "home"
  const { session, authNext } = getState()
  if (PROTECTED_ROUTES.has(route) && !session) {
    update((s) => void (s.authNext = route))
    location.replace("#login")
    return "login"
  }
  if (route === "login" && session) {
    const next = (authNext || "analyze") as Route
    update((s) => void (s.authNext = null))
    location.replace(`#${next}`)
    return next
  }
  return route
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

const HEROES: Partial<Record<Route, { badge?: string; title: string; text: string }>> = {
  explore: {
    title: "Explore Malaysia's tech landscape",
    text: "Browse tech niches and compare talent supply with employer demand across Malaysia.",
  },
  community: {
    title: "Community directory",
    text: "Find upcoming tech events and communities to join across Malaysia, shared by contributors like you.",
  },
}
const DATA = MOCK as unknown as StaticData

export default function App() {
  const [theme, toggleTheme] = useTheme()
  const route = useRoute()
  const store = useStore()
  const [exploreSeen, setExploreSeen] = useState(route === "explore")
  useEffect(preloadViews, [])
  // Off by default: on only after you switch it on (the choice is remembered). It only drives the Explore map.
  const [preferLive, setPreferLive] = useState(() => localStorage.getItem(API_MODE_KEY) === "live")
  const [reachable, setReachable] = useState(false)
  const [probing, setProbing] = useState(preferLive)
  const live = reachable && preferLive
  useEffect(() => {
    // only the choice remembered from last time is probed here; toggleApi probes later switches
    if (localStorage.getItem(API_MODE_KEY) !== "live") return
    api.getStatic().then(() => setReachable(true), () => setReachable(false)).finally(() => setProbing(false))
  }, [])

  function setApiMode(mode: "live" | "sample") {
    localStorage.setItem(API_MODE_KEY, mode)
    setPreferLive(mode === "live")
  }
  // Re-checks the backend on every switch to live, so starting it after the page loaded still works.
  async function toggleApi() {
    if (live) {
      return setApiMode("sample")
    }
    setProbing(true)
    try {
      await api.getStatic()
      setReachable(true)
      setApiMode("live")
      toast("Live API on. Analyze runs on the backend, and the Explore map shows live demand.")
    } catch {
      setReachable(false)
      toast("The backend isn't reachable, so the app stays on sample data.")
    } finally {
      setProbing(false)
    }
  }

  // mount Explore the first time you open it, then keep it (setting state while rendering, as React allows for this)
  if (route === "explore" && !exploreSeen) setExploreSeen(true)

  const hero = HEROES[route]
  return (
    <div className="min-h-svh overflow-x-clip bg-background text-foreground">
      <Header theme={theme} route={route} onToggleTheme={toggleTheme} live={live} apiBusy={probing} onToggleApi={() => void toggleApi()} />
      {/* no bottom padding on the landing page: its pattern runs to the bottom of the window */}
      <main className={cn("mx-auto px-5", route === "home" ? "pb-0" : "pb-24", route === "analyze" ? "max-w-6xl" : "max-w-5xl")}>
        {route === "home" && <Home theme={theme} />}
        {hero && <Hero key={route} theme={theme} pattern {...hero} />}
        <Suspense fallback={<div className="min-h-[50svh]" aria-busy />}>
          {route === "analyze" && <Analyze live={live} />}
          {/* Explore stays mounted after your first visit, so its map isn't rebuilt every time */}
          {exploreSeen && (
            <div hidden={route !== "explore"}>
              <Explore data={DATA} events={store.events} live={live} active={route === "explore"} notify={toast} />
            </div>
          )}
          {route === "community" && <Community />}
          {route === "contribute" && <Contribute />}
          {route === "rewards" && <Rewards />}
          {route === "login" && <Login />}
          {route === "profile" && <Profile active />}
        </Suspense>
      </main>
      <ConfirmHost />
      {store.toast && (
        <div
          key={store.toast.id}
          role="status"
          aria-live="polite"
          className="fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-lg border bg-popover px-4 py-2.5 text-sm text-popover-foreground shadow-lg animate-in fade-in slide-in-from-bottom-2"
        >
          {store.toast.message}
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
}: {
  theme: Theme
  route: Route
  onToggleTheme: () => void
  live: boolean
  apiBusy: boolean
  onToggleApi: () => void
}) {
  const { session } = useStore()
  const nav: Route[] = session ? [...NAV, "contribute", "rewards"] : NAV
  return (
    <header className="sticky top-0 z-20 border-b bg-background/80 backdrop-blur-md dark:bg-[#010409]/85">
      {/* positioned like the old prototype's .topbar: full window width, 28px sides, 68px tall, 36px between logo and tabs
          (16px sides / 20px gap on tablets; on phones 10px sides with the tabs on their own row) */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-2 px-2.5 py-2 sm:min-h-[68px] sm:gap-x-5 sm:px-4 sm:py-0 md:gap-x-9 md:px-7">
        <a href="#home" className="rounded-md transition-opacity hover:opacity-80 sm:mr-5" aria-label="DeveloperTangan home" title="Home">
          {/* the wide logo from the old prototype's header; a white-text variant in dark mode */}
          <img
            src={theme === "dark" ? logoSplitDark : logoSplitLight}
            alt="DeveloperTangan"
            className="block h-[42px] w-auto max-w-[205px] origin-left scale-[1.2] object-contain sm:h-[54px]"
          />
        </a>
        <NavTabs routes={nav} route={route} />
        <Button
          variant="outline"
          size="sm"
          className="ml-auto"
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
          variant="ghost"
          size="icon"
          onClick={onToggleTheme}
          aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          title={theme === "dark" ? "Light mode" : "Dark mode"}
        >
          {theme === "dark" ? <Sun /> : <Moon />}
        </Button>
        {session ? (
          <a href="#profile" aria-label={`Your profile, ${session.name}`} title="Your profile" aria-current={route === "profile" ? "page" : undefined} className="rounded-full transition-opacity hover:opacity-80">
            <Avatar name={initials(session.name)} className="size-8 text-xs" />
          </a>
        ) : (
          <Button asChild variant={route === "login" ? "secondary" : "outline"} size="sm">
            <a href="#login" aria-current={route === "login" ? "page" : undefined}>Log in</a>
          </Button>
        )}
      </div>
    </header>
  )
}

function Hero({
  theme,
  pattern: usePattern = false,
  badge,
  title,
  text,
}: {
  theme: Theme
  /** the landing page's sticker pattern instead of the glyph matrix */
  pattern?: boolean
  /** small pill above the title; none when left out */
  badge?: string
  title: string
  text: string
}) {
  return (
    <section className={cn("relative isolate mb-8 pb-10", usePattern ? "pt-28 md:pt-14" : "pt-14")}>
      {/* full window width, while the hero text stays in the content column */}
      {usePattern ? (
        <>
          {/* the landing page's pattern at 80% tile size (stickers sit closer together), same opacity and dark-mode muting, each hand
              breathing on its own rhythm; fades out at the sides and towards the content below */}
          {/* phones: the title spans the width and would hide the pattern, so an even row of stickers sits above it */}
          <StickerRow className="top-7 md:hidden" />
          <StickerField
            tileWidth={798}
            pulse
            className="absolute inset-y-0 max-md:hidden left-1/2 -z-10 w-screen -translate-x-1/2 opacity-[.36] [mask-image:linear-gradient(to_right,transparent,#000_12%,#000_88%,transparent),linear-gradient(to_bottom,#000_40%,transparent)] [mask-composite:intersect] dark:opacity-[.55] dark:saturate-[.65]"
          />
          {/* a soft patch of page colour behind the heading and text, as on the landing page */}
          <div aria-hidden className="absolute top-8 -left-10 -z-10 h-[calc(100%-1rem)] max-md:top-24 max-md:h-[calc(100%-6rem)] w-[min(44rem,calc(100%+5rem))] rounded-[48px] bg-background blur-lg" />
        </>
      ) : (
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
      )}
      {badge && (
        <BlurFade delay={0.05} inView>
          <div className="mb-4 inline-flex rounded-full border bg-background/70 px-3 py-1 text-xs">
            <AnimatedShinyText className="inline-flex items-center gap-1.5">
              <Sparkles className="size-3.5" /> {badge}
            </AnimatedShinyText>
          </div>
        </BlurFade>
      )}
      <BlurFade delay={0.12} inView>
        <h1 className="max-w-2xl text-4xl font-semibold tracking-tight sm:text-5xl">{title}</h1>
      </BlurFade>
      <BlurFade delay={0.2} inView>
        <p className="mt-4 max-w-xl text-muted-foreground">{text}</p>
      </BlurFade>
    </section>
  )
}


const TAB = "rounded-md px-3 py-1 text-center whitespace-nowrap capitalize transition-colors"
const tabTone = (current: boolean) => (current ? "font-medium text-foreground" : "text-muted-foreground hover:text-foreground")
/** room kept for the menu button when some tabs don't fit (its width plus the gap before it) */
const MENU_ROOM = 40
const GAP = 4

/**
 * The top bar's tabs. As many as fit are shown in a row; the rest move into a menu behind a hamburger button at the
 * end, so no tab is ever cut off at the screen's edge (on phones, signed in, that's usually Contribute and Rewards).
 */
function NavTabs({ routes, route }: { routes: Route[]; route: Route }) {
  const navRef = useRef<HTMLElement>(null)
  const measureRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState(routes.length)
  const [open, setOpen] = useState(false)

  // fit the tabs to the bar's width: measured from an invisible copy of all of them at their natural widths
  useLayoutEffect(() => {
    const nav = navRef.current
    const measure = measureRef.current
    if (!nav || !measure) return
    const fit = () => {
      const widths = [...measure.children].map((tab) => (tab as HTMLElement).offsetWidth)
      const room = nav.clientWidth
      const total = widths.reduce((sum, w) => sum + w, 0) + GAP * (widths.length - 1)
      if (total <= room) return setShown(widths.length)
      let used = MENU_ROOM
      let count = 0
      while (count < widths.length && used + widths[count] + (count ? GAP : 0) <= room) used += widths[count] + (count++ ? GAP : 0)
      setShown(count)
    }
    const observer = new ResizeObserver(fit) // also runs once straight away
    observer.observe(nav)
    observer.observe(measure)
    return () => observer.disconnect()
  }, [routes.length])

  // close the menu on navigation, a click elsewhere, or Esc
  useEffect(() => {
    if (!open) return
    const onDown = (event: PointerEvent) => !menuRef.current?.contains(event.target as Node) && setOpen(false)
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false)
    const onHash = () => setOpen(false)
    document.addEventListener("pointerdown", onDown)
    document.addEventListener("keydown", onKey)
    window.addEventListener("hashchange", onHash)
    return () => {
      document.removeEventListener("pointerdown", onDown)
      document.removeEventListener("keydown", onKey)
      window.removeEventListener("hashchange", onHash)
    }
  }, [open])

  const visible = routes.slice(0, shown)
  const hidden = routes.slice(shown)
  const hiddenCurrent = hidden.includes(route)

  return (
    <nav ref={navRef} className="relative order-last flex w-full min-w-0 gap-1 text-sm sm:order-none sm:w-auto sm:flex-1" aria-label="Main">
      {/* invisible copy at natural widths, for measuring */}
      <div ref={measureRef} aria-hidden className="pointer-events-none invisible absolute top-0 left-0 flex gap-1">
        {routes.map((name) => <span key={name} className={TAB}>{name}</span>)}
      </div>
      {visible.map((name) => (
        <a
          key={name}
          href={`#${name}`}
          aria-current={route === name ? "page" : undefined}
          className={cn(TAB, "flex-1 sm:flex-none", tabTone(route === name))}
        >
          {name}
        </a>
      ))}
      {hidden.length > 0 && (
        <div ref={menuRef} className="relative ml-auto shrink-0 sm:ml-0">
          <Button
            variant="ghost"
            size="icon"
            className={cn("size-8", hiddenCurrent && "bg-muted")}
            aria-label={`More pages: ${hidden.join(", ")}`}
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
          >
            <Menu />
          </Button>
          {open && (
            <div role="menu" className="absolute top-full right-0 z-30 mt-1.5 grid min-w-40 gap-0.5 rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg animate-in fade-in slide-in-from-top-1">
              {hidden.map((name) => (
                <a
                  key={name}
                  role="menuitem"
                  href={`#${name}`}
                  aria-current={route === name ? "page" : undefined}
                  className={cn(TAB, "py-2 text-left hover:bg-muted", tabTone(route === name), route === name && "bg-muted")}
                >
                  {name}
                </a>
              ))}
            </div>
          )}
        </div>
      )}
    </nav>
  )
}

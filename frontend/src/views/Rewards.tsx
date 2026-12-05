// Rewards shop (the old prototype's #rewards): tech event tickets bought with contributor points, in a featured carousel and a
// filterable grid with a sidebar of filters. Redeeming gives a ticket code (demo).
import { useState, type CSSProperties } from "react"
import {
  BookOpen, CalendarDays, ChevronLeft, ChevronRight, Cloud, CodeXml, Coffee, Cpu, CupSoda, Gamepad2, Keyboard, MapPin, Medal,
  MessageSquareText, Search, Shirt, SlidersHorizontal, Soup, Star, Sticker, Ticket, Users, type LucideIcon,
} from "lucide-react"

import { MOCK, type Reward } from "@/lib/demo"
import { copyText, toast, update, useStore, type Account } from "@/lib/store"
import { cn } from "@/lib/utils"
import { StickerSides } from "@/components/demo-ui"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { BlurFade } from "@/components/ui/blur-fade"

const ICONS: Record<string, LucideIcon> = {
  coffee: Coffee, cup: CupSoda, bowl: Soup, book: BookOpen, medal: Medal, star: Star, cloud: Cloud, cpu: Cpu, chat: MessageSquareText,
  ticket: Ticket, gamepad: Gamepad2, people: Users, sticker: Sticker, shirt: Shirt, code: CodeXml, keyboard: Keyboard,
}
const RewardIcon = ({ name, className }: { name: string; className?: string }) => {
  const Icon = ICONS[name] ?? Star
  return <Icon aria-hidden className={className} strokeWidth={1.6} />
}
const SORTS = { recommended: "Recommended", soonest: "Date: soonest first", low: "Points: low to high", high: "Points: high to low", az: "Name: A to Z" }
type Sort = keyof typeof SORTS

const eventDate = (reward: Reward, options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" }) =>
  new Date(`${reward.date}T00:00:00`).toLocaleDateString("en-MY", options)
const periodKey = (reward: Reward) => reward.date.slice(0, 7)
const periodLabel = (key: string) => new Date(`${key}-01T00:00:00`).toLocaleDateString("en-MY", { month: "short", year: "numeric" })
const uniqueSorted = (values: string[]) => [...new Set(values)].sort()
// a soft two-tone wash in each ticket's own hue, darker in dark mode
const hueStyle = (hue: number) => ({ "--h": hue }) as CSSProperties
const ART = "bg-[linear-gradient(135deg,hsl(var(--h)_80%_90%),hsl(calc(var(--h)+45)_70%_80%))] text-[hsl(var(--h)_55%_30%)] dark:bg-[linear-gradient(135deg,hsl(var(--h)_45%_22%),hsl(calc(var(--h)+45)_40%_16%))] dark:text-[hsl(var(--h)_70%_75%)]"

export function Rewards() {
  const { session } = useStore()
  const [brands, setBrands] = useState(new Set<string>())
  const [periods, setPeriods] = useState(new Set<string>())
  const [states, setStates] = useState(new Set<string>())
  const [show, setShow] = useState(new Set<string>())
  const [query, setQuery] = useState("")
  const [sort, setSort] = useState<Sort>("recommended")
  const [filtersHidden, setFiltersHidden] = useState(() => window.matchMedia("(max-width: 900px)").matches)
  const [detail, setDetail] = useState<string | null>(null)
  if (!session) return null

  const isOwned = (reward: Reward) => session.redeemed.some((item) => item.id === reward.id)
  const toggle = (set: Set<string>, setter: (next: Set<string>) => void, key: string) => {
    const next = new Set(set)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    setter(next)
  }
  const active = brands.size + periods.size + states.size + show.size
  const clear = () => {
    ;[setBrands, setPeriods, setStates, setShow].forEach((setter) => setter(new Set()))
    setQuery("")
  }

  const q = query.trim().toLowerCase()
  const rank = (reward: Reward) => (isOwned(reward) ? 2 : reward.cost <= session.points ? 0 : 1)
  const sorters: Record<Sort, (a: Reward, b: Reward) => number> = {
    recommended: (a, b) => rank(a) - rank(b) || a.date.localeCompare(b.date),
    soonest: (a, b) => a.date.localeCompare(b.date),
    low: (a, b) => a.cost - b.cost,
    high: (a, b) => b.cost - a.cost,
    az: (a, b) => a.title.localeCompare(b.title),
  }
  const shown = MOCK.rewards
    .filter((reward) => {
      if (brands.size && !brands.has(reward.organizer)) return false
      if (periods.size && !periods.has(periodKey(reward))) return false
      if (states.size && !states.has(reward.state)) return false
      if (show.has("afford") && (isOwned(reward) || reward.cost > session.points)) return false
      if (show.has("owned") && !isOwned(reward)) return false
      return !q || `${reward.title} ${reward.organizer} ${reward.state}`.toLowerCase().includes(q)
    })
    .sort(sorters[sort])

  const count = (test: (reward: Reward) => boolean) => MOCK.rewards.filter(test).length
  const stateOptions = MOCK.states.filter((state) => MOCK.rewards.some((reward) => reward.state === state))

  // the filters panel: beside the tickets on wide screens, under the toolbar on narrower ones
  const filters = (id: string, className: string) => (
    <aside id={id} aria-label="Filter events" className={cn("grid gap-5 rounded-xl border bg-card p-4 shadow-sm", className)}>
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-semibold">Big names</legend>
        {uniqueSorted(MOCK.rewards.map((reward) => reward.organizer)).map((brand) => (
          <label key={brand} className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-cyan-600" checked={brands.has(brand)} onChange={() => toggle(brands, setBrands, brand)} />
            <span className="flex-1">{brand}</span>
            <span className="text-xs text-muted-foreground">{count((reward) => reward.organizer === brand)}</span>
          </label>
        ))}
      </fieldset>
      <ChipGroup legend="Period" icon={CalendarDays} options={uniqueSorted(MOCK.rewards.map(periodKey))} label={periodLabel} selected={periods} onToggle={(key) => toggle(periods, setPeriods, key)} />
      <ChipGroup legend="State" icon={MapPin} options={stateOptions} label={(state) => state} selected={states} onToggle={(key) => toggle(states, setStates, key)} />
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-semibold">Show only</legend>
        {[["afford", "Can redeem now"], ["owned", "Redeemed by me"]].map(([key, label]) => (
          <label key={key} className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-cyan-600" checked={show.has(key)} onChange={() => toggle(show, setShow, key)} /> {label}
          </label>
        ))}
      </fieldset>
      {(active > 0 || query) && <Button size="sm" variant="outline" onClick={clear}>Clear all filters</Button>}
    </aside>
  )

  return (
    <div className="relative isolate grid gap-5 pt-10">
      <StickerSides column={1024} />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">Rewards shop</h1>
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <label className="relative min-w-0 flex-1 sm:flex-none">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <span className="sr-only">Search events</span>
            <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search events" autoComplete="off" className="w-full bg-background pl-8 sm:w-64" />
          </label>
          <span className="inline-flex h-9 items-center gap-1.5 rounded-md border bg-background px-3 text-sm font-semibold tabular-nums" title="Your points balance">
            <Coin /> {session.points.toLocaleString()}<span className="sr-only"> points</span>
          </span>
        </div>
      </div>

      <div className={cn("grid items-start gap-5", !filtersHidden && "lg:grid-cols-[minmax(0,1fr)_250px]")}>
        <div className="grid min-w-0 gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground" aria-live="polite">{shown.length} of {MOCK.rewards.length} event tickets</p>
            <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
              <span className="text-sm whitespace-nowrap text-muted-foreground">Sort by</span>
              <Select value={sort} onValueChange={(value) => setSort(value as Sort)}>
                <SelectTrigger className="min-w-0 flex-1 bg-background sm:w-48 sm:flex-none" aria-label="Sort by"><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(SORTS).map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}</SelectContent>
              </Select>
              <Button variant="outline" onClick={() => setFiltersHidden(!filtersHidden)} aria-expanded={!filtersHidden} aria-controls="shopFilters shopFiltersInline">
                {filtersHidden ? "Show" : "Hide"} filters{active ? ` (${active})` : ""} <SlidersHorizontal />
              </Button>
            </div>
          </div>

          {/* below the side-by-side width, the filters open right under the toolbar, where you pressed the button */}
          {!filtersHidden && filters("shopFiltersInline", "lg:hidden")}
          <Featured session={session} onOpen={setDetail} />

          {shown.length ? (
            <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-4">
              {shown.map((reward, index) => (
                <BlurFade key={reward.id} inView delay={Math.min(index, 8) * 0.03}>
                  <RewardCard reward={reward} session={session} onOpen={() => setDetail(reward.id)} />
                </BlurFade>
              ))}
            </div>
          ) : (
            <div className="grid justify-items-center gap-2 rounded-xl border border-dashed p-10 text-center">
              <p><strong>No event tickets match.</strong></p>
              <p className="text-sm text-muted-foreground">Try another state, period or organiser.</p>
              <Button size="sm" variant="outline" onClick={clear}>Clear all filters</Button>
            </div>
          )}
        </div>

        {!filtersHidden && filters("shopFilters", "hidden lg:sticky lg:top-24 lg:grid")}
      </div>

      <RewardDialog id={detail} session={session} onClose={() => setDetail(null)} />
    </div>
  )
}

function Coin({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn("size-4 shrink-0", className)}>
      <circle cx="12" cy="12" r="10" className="fill-amber-300 stroke-amber-500" strokeWidth="1.5" />
      <path d="m12 6.8 1.6 3.3 3.6.5-2.6 2.5.6 3.6-3.2-1.7-3.2 1.7.6-3.6-2.6-2.5 3.6-.5z" className="fill-amber-500" />
    </svg>
  )
}

function Price({ reward, session }: { reward: Reward; session: Account }) {
  if (session.redeemed.some((item) => item.id === reward.id)) return <span className="text-sm font-medium text-emerald-600 dark:text-emerald-400">Ticket redeemed</span>
  const short = reward.cost - session.points
  return (
    <span className="grid gap-0.5">
      <span className={cn("inline-flex items-center gap-1.5 font-semibold tabular-nums", short > 0 && "text-muted-foreground")}>
        <Coin className={cn(short > 0 && "opacity-50")} /> {reward.cost}
      </span>
      {short > 0 && <small className="text-xs text-muted-foreground">{short} more needed</small>}
    </span>
  )
}

function RewardCard({ reward, session, onOpen }: { reward: Reward; session: Account; onOpen: () => void }) {
  const owned = session.redeemed.some((item) => item.id === reward.id)
  return (
    <button
      type="button"
      onClick={onOpen}
      style={hueStyle(reward.hue)}
      className="group flex h-full w-full flex-col overflow-hidden rounded-xl border bg-card text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:outline-none"
    >
      <span className={cn("relative grid h-36 place-items-center", ART)} aria-hidden>
        <span className="grid size-24 place-items-center rounded-full border-2 border-dashed border-current/30">
          <RewardIcon name={reward.icon} className="size-12 transition-transform group-hover:scale-110" />
        </span>
        <span className="absolute top-2.5 right-2.5 grid rounded-md bg-background px-2 py-1 text-center leading-none text-foreground shadow-sm">
          <strong className="text-lg">{eventDate(reward, { day: "numeric" })}</strong>
          <span className="text-[10px] font-semibold uppercase">{eventDate(reward, { month: "short" })}</span>
        </span>
        {owned && <span className="absolute top-2.5 left-2.5 rounded-full bg-emerald-600 px-2 py-0.5 text-[11px] font-medium text-white">✓ Owned</span>}
      </span>
      <span className="flex flex-1 flex-col gap-1.5 p-3.5">
        <span className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">{reward.organizer}</span>
        <strong className="text-sm leading-snug font-semibold">{reward.title}</strong>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><CalendarDays className="size-3.5" />{eventDate(reward)}</span>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><MapPin className="size-3.5" />{reward.state}</span>
        <span className="mt-auto pt-1"><Price reward={reward} session={session} /></span>
      </span>
    </button>
  )
}

function Featured({ session, onOpen }: { session: Account; onOpen: (id: string) => void }) {
  const featured = MOCK.rewards.filter((reward) => reward.featured)
  const [index, setIndex] = useState(0)
  if (!featured.length) return null
  const reward = featured[((index % featured.length) + featured.length) % featured.length]
  const owned = session.redeemed.some((item) => item.id === reward.id)
  return (
    <section
      aria-roledescription="carousel"
      aria-label="Featured events"
      style={hueStyle(reward.hue)}
      className="relative flex min-h-56 items-center overflow-hidden rounded-2xl bg-[linear-gradient(120deg,hsl(var(--h)_55%_32%),hsl(calc(var(--h)+30)_50%_42%))] px-6 pt-7 pb-14 text-white sm:px-16 sm:py-8"
    >
      <div className="relative z-10 grid max-w-md gap-2" aria-live="polite">
        <span className="text-[11px] font-semibold tracking-widest uppercase opacity-80">Featured · {reward.organizer}</span>
        <h3 className="text-2xl text-white sm:text-3xl dark:text-white">{reward.title}</h3>
        <p className="text-sm opacity-85">{eventDate(reward, { weekday: "short", day: "numeric", month: "short", year: "numeric" })} · {reward.state}</p>
        <Button className="mt-2 justify-self-start bg-white text-zinc-900 hover:bg-white/90" onClick={() => onOpen(reward.id)}>
          {owned ? "View ticket" : <><Coin /> {reward.cost} pts · Get ticket</>}
        </Button>
      </div>
      <span aria-hidden className="absolute top-1/2 right-10 hidden size-40 -translate-y-1/2 rotate-6 place-items-center rounded-3xl bg-white/15 sm:grid">
        <RewardIcon name={reward.icon} className="size-20" />
      </span>
      {featured.length > 1 && (
        <>
          <button type="button" aria-label="Previous featured event" onClick={() => setIndex(index - 1)} className="absolute bottom-2.5 left-4 grid size-8 place-items-center sm:top-1/2 sm:bottom-auto sm:left-3 sm:size-9 sm:-translate-y-1/2 rounded-full bg-black/30 hover:bg-black/50"><ChevronLeft className="size-5" /></button>
          <button type="button" aria-label="Next featured event" onClick={() => setIndex(index + 1)} className="absolute right-4 bottom-2.5 grid size-8 place-items-center sm:top-1/2 sm:right-3 sm:bottom-auto sm:size-9 sm:-translate-y-1/2 rounded-full bg-black/30 hover:bg-black/50"><ChevronRight className="size-5" /></button>
          <span className="absolute bottom-5 left-1/2 flex -translate-x-1/2 gap-1.5 sm:bottom-3">
            {featured.map((item, i) => (
              <button key={item.id} type="button" aria-label={`Show ${item.title}`} aria-current={item === reward ? "true" : undefined} onClick={() => setIndex(i)} className={cn("h-1.5 rounded-full bg-white/50 transition-all", item === reward ? "w-6 bg-white" : "w-1.5")} />
            ))}
          </span>
        </>
      )}
    </section>
  )
}

function ChipGroup({ legend, icon: Icon, options, label, selected, onToggle }: { legend: string; icon: LucideIcon; options: string[]; label: (key: string) => string; selected: Set<string>; onToggle: (key: string) => void }) {
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm font-semibold">{legend}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={selected.has(key)}
            onClick={() => onToggle(key)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors",
              selected.has(key) ? "border-cyan-600 bg-cyan-50 text-cyan-800 dark:border-[#58a6ff] dark:bg-[#388bfd1a] dark:text-[#58a6ff]" : "hover:bg-muted",
            )}
          >
            <Icon className="size-3.5" /> {label(key)}
          </button>
        ))}
      </div>
    </fieldset>
  )
}

function RewardDialog({ id, session, onClose }: { id: string | null; session: Account; onClose: () => void }) {
  const reward = MOCK.rewards.find((entry) => entry.id === id)
  const owned = reward ? session.redeemed.find((item) => item.id === reward.id) : undefined
  const short = reward ? reward.cost - session.points : 0

  function redeem() {
    if (!reward || short > 0 || owned) return
    update((s) => {
      s.session!.points -= reward.cost
      s.session!.redeemed.push({ ...reward, code: `DT-${reward.id.toUpperCase()}-${String(s.session!.redeemed.length + 1).padStart(3, "0")}` })
    })
    toast(`Ticket for ${reward.title} redeemed. Your code is ready.`)
  }

  return (
    <Dialog open={!!reward} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="gap-4 p-6 sm:max-w-md">
        {reward && (
          <>
            <div style={hueStyle(reward.hue)} className={cn("grid h-36 place-items-center rounded-xl", ART)} aria-hidden>
              <RewardIcon name={reward.icon} className="size-14" />
            </div>
            <DialogHeader>
              <DialogTitle>{reward.title}</DialogTitle>
              <DialogDescription>{reward.organizer}</DialogDescription>
            </DialogHeader>
            <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
              <span className="flex items-center gap-1.5"><CalendarDays className="size-4" />{eventDate(reward, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</span>
              <span className="flex items-center gap-1.5"><MapPin className="size-4" />{reward.state}</span>
            </p>
            <p className="text-sm">{reward.description}</p>
            <div className="flex items-center justify-between rounded-lg border bg-muted/40 px-3 py-2">
              <span className="inline-flex items-center gap-1.5 font-semibold"><Coin /> {reward.cost} points</span>
              <span className="text-sm text-muted-foreground">You have {session.points}</span>
            </div>
            {owned ? (
              <div className="flex items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 dark:border-emerald-900 dark:bg-emerald-950/40">
                <span className="text-sm text-muted-foreground">Ticket code</span>
                <code className="flex-1 font-mono font-semibold">{owned.code}</code>
                <Button size="sm" variant="outline" onClick={() => copyText(owned.code)}>Copy</Button>
              </div>
            ) : (
              <Button disabled={short > 0} onClick={redeem}>{short > 0 ? `${short} more points needed` : `Get ticket for ${reward.cost} points`}</Button>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

// Contributor dashboard (the old prototype's #contribute): your points and level, the events you've sent in with their review
// status, and how points work. Reviews are simulated: "Simulate review" moves an event one step.
import { useEffect, useRef, useState, type FormEvent } from "react"
import confetti from "canvas-confetti"
import { Plus } from "lucide-react"

import { dateLabel, today } from "@/lib/format"
import { CONTRIBUTOR_LEVELS, MOCK, POINTS_PER_EVENT, type Contribution } from "@/lib/demo"
import { toast, update, useStore } from "@/lib/store"
import { cn } from "@/lib/utils"
import { StickerSides } from "@/components/demo-ui"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { BlurFade } from "@/components/ui/blur-fade"
import { NumberTicker } from "@/components/ui/number-ticker"

const STATUS_LABELS: Record<Contribution["status"], string> = { submitted: "Waiting for review", reviewing: "Being checked", verified: "Verified", rejected: "Rejected" }
const STATUS_STYLES: Record<Contribution["status"], { text: string; dot: string }> = {
  submitted: { text: "text-amber-600 dark:text-amber-400", dot: "border-2 border-amber-500" },
  reviewing: { text: "text-amber-600 dark:text-amber-400", dot: "border-2 border-amber-500" },
  verified: { text: "text-emerald-600 dark:text-emerald-400", dot: "bg-emerald-500" },
  rejected: { text: "text-rose-600 dark:text-rose-400", dot: "bg-rose-500" },
}
const TABS = [["all", "All"], ["pending", "Waiting"], ["verified", "Verified"], ["rejected", "Rejected"]] as const
type Tab = (typeof TABS)[number][0]
const isPending = (item: Contribution) => item.status === "submitted" || item.status === "reviewing"
let contributionId = 5

export function Contribute() {
  const { session } = useStore()
  const [tab, setTab] = useState<Tab>("all")
  const [adding, setAdding] = useState(false)
  const pointsRef = useRef<HTMLSpanElement>(null)
  // the confetti is drawn on a page-wide canvas: clear it when you leave, so it doesn't rain on the next page
  useEffect(() => () => void confetti.reset(), [])
  if (!session) return null

  const groups: Record<Tab, Contribution[]> = {
    all: session.contributions,
    pending: session.contributions.filter(isPending),
    verified: session.contributions.filter((item) => item.status === "verified"),
    rejected: session.contributions.filter((item) => item.status === "rejected"),
  }
  const verified = groups.verified.length
  const levelIndex = CONTRIBUTOR_LEVELS.findLastIndex((level) => verified >= level.min)
  const level = CONTRIBUTOR_LEVELS[levelIndex]
  const nextLevel = CONTRIBUTOR_LEVELS[levelIndex + 1]
  const owned = (id: string) => session.redeemed.some((item) => item.id === id)
  const affordable = MOCK.rewards.filter((reward) => reward.cost <= session.points && !owned(reward.id)).length
  const cheapest = MOCK.rewards.filter((reward) => !owned(reward.id)).sort((x, y) => x.cost - y.cost)[0]
  const toGo = nextLevel ? nextLevel.min - verified : 0

  // Three stops on the level track: the level before yours, yours and the next one (shifted at the ends).
  const start = Math.max(0, Math.min(levelIndex - 1, CONTRIBUTOR_LEVELS.length - 3))
  const stops = CONTRIBUTOR_LEVELS.slice(start, start + 3)
  const position = levelIndex - start
  const toward = nextLevel && position < 2 ? (verified - level.min) / (nextLevel.min - level.min) : 0
  const fill = nextLevel ? Math.min(100, (position + toward) * 50) : 100

  return (
    <div className="relative isolate grid gap-12 pt-10">
      <StickerSides column={1024} />
      <BlurFade inView>
        <section aria-labelledby="dashName" className="grid max-w-lg gap-4">
          <p id="dashName" className="text-muted-foreground">{session.name}, {level.name}</p>
          <p className="flex items-end gap-3">
            <span ref={pointsRef}><NumberTicker value={session.points} onComplete={() => celebrate(pointsRef.current)} className="font-heading text-8xl leading-none font-semibold tracking-[-.055em] sm:text-9xl" /></span>
            <span className="pb-3 text-xl font-medium text-cyan-700 dark:text-[#58a6ff]">points</span>
          </p>
          <p className="text-sm">
            {nextLevel ? (
              <><strong>{toGo === 1 ? "One more verified event" : `${toGo} more verified events`}</strong> and you’re a {nextLevel.name}.</>
            ) : (
              <><strong>You’ve reached the top level.</strong> Thank you for keeping the community informed.</>
            )}
            {affordable ? (
              <> <a className="underline underline-offset-2" href="#rewards">{affordable} {affordable === 1 ? "ticket is" : "tickets are"} ready to redeem</a>.</>
            ) : cheapest ? (
              <> {cheapest.cost - session.points} more points for your first <a className="underline underline-offset-2" href="#rewards">event ticket</a>.</>
            ) : null}
          </p>
          <ol className="relative mt-2 grid grid-cols-3" aria-label="Contributor levels">
            <li aria-hidden className="absolute top-[7px] right-[16%] left-[2%] h-0.5 bg-muted">
              <span className="block h-full bg-cyan-600 dark:bg-[#58a6ff]" style={{ width: `${fill}%` }} />
            </li>
            {stops.map((stop, index) => {
              const state = index < position ? "done" : index === position ? "current" : ""
              return (
                <li key={stop.name} aria-current={state === "current" ? "step" : undefined} className={cn("relative grid gap-2 text-xs", index === 1 && "justify-items-center", index === 2 && "justify-items-end")}>
                  <span
                    aria-hidden
                    className={cn(
                      "size-4 rounded-full border-2 bg-background",
                      state === "done" && "border-cyan-600 bg-cyan-600 dark:border-[#58a6ff] dark:bg-[#58a6ff]",
                      state === "current" && "border-cyan-600 dark:border-[#58a6ff]",
                      !state && "border-muted-foreground/30",
                    )}
                  />
                  <span className={cn("text-muted-foreground", state === "current" && "font-semibold text-foreground")}>{stop.name}</span>
                </li>
              )
            })}
          </ol>
        </section>
      </BlurFade>

      <BlurFade inView delay={0.05}>
        <section aria-labelledby="eventsTitle" className="grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="eventsTitle" className="text-2xl font-semibold tracking-tight">Events you’ve sent in</h2>
            <Button onClick={() => setAdding(true)}><Plus /> Add an event</Button>
          </div>
          <div className="flex gap-5 border-b text-sm" role="tablist" aria-label="Filter events">
            {TABS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                onClick={() => setTab(key)}
                className={cn("-mb-px border-b-2 pb-2 transition-colors", tab === key ? "border-foreground font-medium" : "border-transparent text-muted-foreground hover:text-foreground")}
              >
                {label} <span className="text-xs text-muted-foreground">{groups[key].length}</span>
              </button>
            ))}
          </div>
          <div role="tabpanel" aria-labelledby="eventsTitle" className="divide-y border-b">
            {groups[tab].length ? (
              groups[tab].map((item) => <ContributionRow key={item.id} item={item} />)
            ) : session.contributions.length ? (
              <p className="py-6 text-sm text-muted-foreground">No {tab === "pending" ? "events waiting for review" : `${tab} events`}.</p>
            ) : (
              <div className="grid justify-items-start gap-2 py-6">
                <p><strong>You haven’t sent in any events yet.</strong></p>
                <p className="text-sm text-muted-foreground">Add an upcoming tech event to earn your first 50 points.</p>
                <Button size="sm" onClick={() => setAdding(true)}>Add an event</Button>
              </div>
            )}
          </div>
        </section>
      </BlurFade>

      <BlurFade inView delay={0.1}>
        <section aria-labelledby="earnTitle" className="grid gap-4 border-t pt-8">
          <h3 id="earnTitle" className="text-lg font-semibold">How points work</h3>
          <ol className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["Send in an event", <>Paste a public link to an upcoming Malaysian tech event.</>],
              ["We check it", <>Reviewers confirm the date, the organiser and that nobody listed it first.</>],
              ["Earn 50 points", <>Verified events go live in Explore and count towards your next level.</>],
              ["Spend them", <>Swap points for tech event tickets in the <a className="text-cyan-700 hover:underline dark:text-[#58a6ff]" href="#rewards">rewards shop</a>.</>],
            ].map(([title, text], index) => (
              <li key={String(title)} className="flex gap-3">
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-cyan-100 text-xs font-semibold text-cyan-800 dark:bg-[#388bfd26] dark:text-[#58a6ff]">{index + 1}</span>
                <div className="grid gap-1">
                  <strong className="text-sm">{title}</strong>
                  <p className="text-sm text-muted-foreground">{text}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      </BlurFade>

      <AddEventDialog open={adding} onClose={() => setAdding(false)} />
    </div>
  )
}

// The background stickers' colours (pink, purple, blue, green, yellow, orange)
const CONFETTI_COLORS = ["#e84890", "#b878f8", "#88a8f8", "#58c880", "#f8b838", "#f88838"]

/** A short burst of confetti from both sides of the points number once it has counted up. Skipped for people who
 *  prefer reduced motion. */
function celebrate(anchor: HTMLElement | null) {
  if (!anchor) return
  const box = anchor.getBoundingClientRect()
  const y = (box.top + box.height / 2) / window.innerHeight
  const burst = { particleCount: 45, spread: 60, startVelocity: 38, ticks: 160, scalar: 0.9, colors: CONFETTI_COLORS, disableForReducedMotion: true, zIndex: 60 }
  void confetti({ ...burst, angle: 60, origin: { x: box.left / window.innerWidth, y } })
  void confetti({ ...burst, angle: 120, origin: { x: box.right / window.innerWidth, y } })
}

function ContributionRow({ item }: { item: Contribution }) {
  const pending = isPending(item)
  const points = item.status === "verified" ? `+${POINTS_PER_EVENT}` : pending ? `up to ${POINTS_PER_EVENT}` : "0"
  return (
    <div className="grid gap-2 py-4 sm:grid-cols-[minmax(0,1fr)_120px_170px_80px] sm:items-center" role="row">
      <div role="cell" className="grid gap-0.5">
        <p className="font-medium">{item.title}</p>
        <p className="text-sm text-muted-foreground">{item.type || "Event"} · {item.niche} · {item.state}</p>
        {item.status === "rejected" && <p className="text-sm text-rose-600 dark:text-rose-400">{item.note.replace(/\s*No points awarded\.?$/, "")}</p>}
      </div>
      <div role="cell" className="text-sm text-muted-foreground">{dateLabel(item.date)}</div>
      <div role="cell" className={cn("grid gap-0.5 text-sm", STATUS_STYLES[item.status].text)}>
        <span className="flex items-center gap-2"><span aria-hidden className={cn("size-2.5 rounded-full", STATUS_STYLES[item.status].dot)} />{STATUS_LABELS[item.status]}</span>
        {pending && (
          <button type="button" className="justify-self-start pl-[18px] text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground" title="Demo only: moves this event to the next review step" onClick={() => review(item.id)}>
            Simulate review
          </button>
        )}
      </div>
      <div role="cell" className={cn("text-right text-lg font-semibold tabular-nums", pending && "text-base font-medium text-muted-foreground")}>{points}</div>
    </div>
  )
}

function review(id: string) {
  let message = ""
  update((s) => {
    const item = s.session?.contributions.find((contribution) => contribution.id === id)
    if (!item || !isPending(item)) return
    if (item.status === "submitted") {
      item.status = "reviewing"
      item.note = "Validation started. Complete the review again to finish."
      message = "Your event is being checked."
      return
    }
    const duplicate = s.events.some((event) => (item.link && item.link === event.link) || (item.title.toLowerCase() === event.title.toLowerCase() && item.date === event.date))
    if (duplicate || item.date < today()) {
      item.status = "rejected"
      item.note = duplicate ? "This event is already in the public feed. No points awarded." : "The event date has passed. No points awarded."
      message = "Event rejected. See the reason in the list."
    } else {
      item.status = "verified"
      item.note = "Validation complete. Published to the public feed. +50 points awarded."
      s.session!.points += POINTS_PER_EVENT
      s.events.push({ ...item, price: "Free", description: item.notes || "A community-submitted event." })
      message = "Verified. +50 points; event added to Explore."
    }
  })
  if (message) toast(message)
}

function AddEventDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const blank = { link: "", title: "", niche: MOCK.niches[0].name, type: MOCK.types[0], date: "", state: MOCK.states[0], notes: "" }
  const [form, setForm] = useState(blank)
  const [error, setError] = useState("")
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setForm(blank)
      setError("")
    }
  }
  const set = (key: keyof typeof blank) => (value: string) => setForm((current) => ({ ...current, [key]: value }))

  function submit(event: FormEvent) {
    event.preventDefault()
    let url: URL
    try {
      url = new URL(form.link)
    } catch {
      return setError("Enter the event's full link, starting with https://.")
    }
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return setError("Use a public HTTP or HTTPS event link without embedded credentials.")
    if (!form.title.trim()) return setError("Enter an event name.")
    url.hash = ""
    update((s) => {
      s.session!.contributions.unshift({
        id: `contrib-${contributionId++}`, title: form.title.trim(), link: url.href, niche: form.niche, type: form.type, date: form.date, state: form.state,
        notes: form.notes.trim(), status: "submitted", note: "Submitted for validation. Not visible in Explore until verified.",
      })
    })
    onClose()
    toast("Event sent in. Follow its review below.")
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="gap-5 p-6 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New contribution</DialogTitle>
          <DialogDescription>Use the public Luma event page link and copy the details shown there. Listings are reviewed before they appear publicly.</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submit}>
          <div className="grid gap-2">
            <Label htmlFor="cLink">Public event page link</Label>
            <Input id="cLink" type="url" required value={form.link} onChange={(e) => set("link")(e.target.value)} placeholder="https://lu.ma/your-event" />
            <p className="text-xs text-muted-foreground">A Luma event page works best. Other public event pages are accepted too.</p>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="cTitle">Event name</Label>
            <Input id="cTitle" required value={form.title} onChange={(e) => set("title")(e.target.value)} placeholder="e.g. Build With AI KL" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Choice id="cNiche" label="Niche" value={form.niche} onChange={set("niche")} options={MOCK.niches.map((n) => n.name)} />
            <Choice id="cType" label="Type" value={form.type} onChange={set("type")} options={MOCK.types} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="cDate">Date</Label>
              <Input id="cDate" type="date" required min={today()} value={form.date} onChange={(e) => set("date")(e.target.value)} />
            </div>
            <Choice id="cState" label="Location" value={form.state} onChange={set("state")} options={[...MOCK.states, "Online"]} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="cNotes">Notes (optional)</Label>
            <Textarea id="cNotes" rows={2} value={form.notes} onChange={(e) => set("notes")(e.target.value)} placeholder="Anything reviewers should know" />
            <p className="text-xs text-muted-foreground">Verified events appear in Explore; track progress from your dashboard.</p>
          </div>
          {error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit">Submit for validation</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Choice({ id, label, value, onChange, options }: { id: string; label: string; value: string; onChange: (value: string) => void; options: string[] }) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-full"><SelectValue /></SelectTrigger>
        <SelectContent>{options.map((option) => <SelectItem key={option} value={option}>{option}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  )
}

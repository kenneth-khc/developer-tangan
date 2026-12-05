// Community directory: upcoming events and communities across Malaysia, with their own state and niche filters.
// Every listing is contributor-submitted and reviewed (Contribute), and the page says so.
import { useState, type ReactNode } from "react"
import { BadgeCheck, CalendarDays, Plus, Users } from "lucide-react"

import type { Community as CommunityItem, EventItem } from "@/lib/api"
import { dateLabel } from "@/lib/format"
import { MOCK } from "@/lib/demo"
import { publicEvents, useStore } from "@/lib/store"
import { Eyebrow } from "@/components/demo-ui"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { BlurFade } from "@/components/ui/blur-fade"

type Detail = { title: string; meta: string; body: string; chips: string[]; source: string }

export function Community() {
  const { events, session } = useStore()
  // events you sent in yourself (verified through Contribute) are credited to you
  const yours = (event: EventItem) => !!session?.contributions.some((c) => c.id === event.id)
  const [state, setState] = useState("all")
  const [niche, setNiche] = useState("all")
  const [detail, setDetail] = useState<Detail | null>(null)
  const fits = (item: string, location: string) =>
    (niche === "all" || item === niche) && (state === "all" || location === state || location === "Online")
  const upcoming = publicEvents(events).filter((e) => fits(e.niche, e.state))
  const communities = MOCK.communities.filter((c) => fits(c.niche, c.location))

  const showEvent = (event: EventItem) =>
    setDetail({ title: event.title, meta: `${event.type} · ${dateLabel(event.date)} · ${event.state}`, body: event.description, chips: [event.niche, event.price || "Free"], source: yours(event) ? "Submitted by you and checked by reviewers." : "Submitted by a community contributor and checked by reviewers." })
  const showCommunity = (community: CommunityItem) =>
    setDetail({ title: community.title, meta: `${community.platform} · ${community.location}`, body: community.description, chips: [community.niche], source: "Shared by a community contributor and checked by reviewers." })

  return (
    <section aria-labelledby="directory-title" className="grid gap-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="grid gap-1">
          <Eyebrow>Get involved</Eyebrow>
          <h2 id="directory-title" className="text-2xl font-semibold tracking-tight">Events and communities</h2>
          <p className="max-w-xl text-sm text-muted-foreground">
            Every event and community here was sent in by a contributor and checked by reviewers before it was listed.{" "}
            <a href="#contribute" className="inline-flex items-center gap-0.5 font-medium text-cyan-700 hover:underline dark:text-[#58a6ff]">
              <Plus className="size-3.5" /> Know one we’re missing? Add it
            </a>
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <FilterSelect id="directory-state" label="State" value={state} onChange={setState} all="All states" options={MOCK.states} />
          <FilterSelect id="directory-niche" label="Niche" value={niche} onChange={setNiche} all="All niches" options={MOCK.niches.map((n) => n.name)} />
        </div>
      </div>
      <div className="grid items-start gap-6 md:grid-cols-2">
        <BlurFade inView delay={0.05}>
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><CalendarDays className="size-4" /> Upcoming events <Count n={upcoming.length} /></CardTitle>
              <Sourced>Shared by contributors · reviewed before listing</Sourced>
            </CardHeader>
            <CardContent>
              <List empty="No matching events. Try another state or niche.">
                {upcoming.map((event) => (
                  <Row key={event.id} title={event.title} meta={`${dateLabel(event.date)} · ${event.state} · ${event.type}`} chips={[event.niche, event.price || "Free"]} onOpen={() => showEvent(event)} action="Details" />
                ))}
              </List>
            </CardContent>
          </Card>
        </BlurFade>
        <BlurFade inView delay={0.1}>
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Users className="size-4" /> Communities <Count n={communities.length} /></CardTitle>
              <Sourced>Shared by contributors · reviewed before listing</Sourced>
            </CardHeader>
            <CardContent>
              <List empty="No matching communities. Try another state or niche.">
                {communities.map((community) => (
                  <Row key={community.title} title={community.title} meta={`${community.platform} · ${community.location}`} chips={[community.niche]} onOpen={() => showCommunity(community)} action="About" />
                ))}
              </List>
            </CardContent>
          </Card>
        </BlurFade>
      </div>

      <Dialog open={!!detail} onOpenChange={(open) => !open && setDetail(null)}>
        <DialogContent className="gap-4 p-6 sm:max-w-lg">
          <DialogHeader className="pr-6">
            <DialogTitle>{detail?.title}</DialogTitle>
            <DialogDescription>{detail?.meta}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap gap-1.5">{detail?.chips.map((c) => <Badge key={c} variant="outline" className="font-normal">{c}</Badge>)}</div>
          <p className="text-sm">{detail?.body}</p>
          <p className="flex items-center gap-1.5 border-t pt-3 text-xs text-muted-foreground"><BadgeCheck className="size-4 text-emerald-600 dark:text-emerald-400" /> {detail?.source}</p>
        </DialogContent>
      </Dialog>
    </section>
  )
}

function FilterSelect({ id, label, value, onChange, all, options }: { id: string; label: string; value: string; onChange: (value: string) => void; all: string; options: string[] }) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-48"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="all">{all}</SelectItem>
          {options.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  )
}

const Sourced = ({ children }: { children: ReactNode }) => (
  <CardDescription className="flex items-center gap-1.5 text-xs"><BadgeCheck className="size-3.5 text-emerald-600 dark:text-emerald-400" /> {children}</CardDescription>
)

const Count = ({ n }: { n: number }) => <span className="text-sm font-normal text-muted-foreground">· {n}</span>

function List({ empty, children }: { empty: string; children: ReactNode[] }) {
  return children.length ? <div className="divide-y rounded-lg border">{children}</div> : <p className="text-sm text-muted-foreground">{empty}</p>
}

function Row({ title, meta, chips, action, onOpen }: { title: string; meta: string; chips: string[]; action: string; onOpen: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3 p-3">
      <div className="grid min-w-0 gap-1">
        <p className="font-medium">{title}</p>
        <p className="text-xs text-muted-foreground">{meta}</p>
        <div className="flex flex-wrap gap-1 pt-0.5">{chips.map((c) => <Badge key={c} variant="secondary" className="font-normal">{c}</Badge>)}</div>
      </div>
      <Button size="sm" variant="outline" onClick={onOpen}>{action}</Button>
    </div>
  )
}

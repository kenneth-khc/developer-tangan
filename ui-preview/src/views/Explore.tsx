import { useState, type ReactNode } from "react"
import { CalendarDays, GraduationCap, MapPin, Users } from "lucide-react"

import type { Community, EventItem, StaticData } from "@/lib/api"
import { dateLabel, today } from "@/lib/format"
import { cn } from "@/lib/utils"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { BlurFade } from "@/components/ui/blur-fade"
import { NumberTicker } from "@/components/ui/number-ticker"

type Detail = { title: string; meta: string; body: string; chips: string[] }

export function Explore({ data, events }: { data: StaticData; events: EventItem[] }) {
  const [state, setState] = useState("all")
  const [niche, setNiche] = useState("all")
  const [detail, setDetail] = useState<Detail | null>(null)

  const inState = (where: string) => state === "all" || where === state || where === "Online"
  const inNiche = (item: string) => niche === "all" || item === niche
  const upcoming = events
    .filter((e) => e.status === "verified" && e.date >= today() && inNiche(e.niche) && inState(e.state))
    .sort((a, b) => a.date.localeCompare(b.date))
  const communities = data.communities.filter((c) => inNiche(c.niche) && inState(c.location))
  const institutions = data.institutions.filter((i) => (niche === "all" || i.niches.includes(niche)) && (state === "all" || i.state === state))
  const maxDemand = Math.max(...data.niches.map((n) => Math.max(n.demand, n.supply)))

  const showEvent = (event: EventItem) =>
    setDetail({ title: event.title, meta: `${event.type} · ${dateLabel(event.date)} · ${event.state}`, body: event.description, chips: [event.niche, event.price || "Free"] })
  const showCommunity = (community: Community) =>
    setDetail({ title: community.title, meta: `${community.platform} · ${community.location}`, body: community.description, chips: [community.niche] })

  return (
    <div className="grid gap-6">
      <BlurFade inView delay={0.25}>
        <Card>
          <CardHeader>
            <CardTitle>Demand by niche</CardTitle>
            <CardDescription>
              Open roles against available talent. Illustrative sample figures, not live market data. Select a niche to filter everything below.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {data.niches.map((item) => {
              const selected = niche === item.name
              const ratio = item.demand / item.supply
              return (
                <button
                  key={item.name}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setNiche(selected ? "all" : item.name)}
                  className={cn(
                    "grid gap-3 rounded-xl border p-4 text-left transition-colors hover:border-cyan-300 dark:hover:border-[#388bfd66]",
                    selected && "border-cyan-500 bg-cyan-50/50 ring-1 ring-cyan-500 dark:border-[#58a6ff] dark:bg-[#388bfd1a] dark:ring-[#58a6ff]",
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-medium">{item.name}</span>
                    <Badge
                      variant="outline"
                      className={cn(
                        "shrink-0 font-normal",
                        ratio >= 2 ? "border-emerald-200 text-emerald-700 dark:border-emerald-900 dark:text-emerald-300" : ratio < 1 ? "text-muted-foreground" : "border-amber-200 text-amber-700 dark:border-amber-900 dark:text-amber-300",
                      )}
                    >
                      {ratio >= 1 ? `${ratio.toFixed(1)}× demand` : "Crowded"}
                    </Badge>
                  </div>
                  <div className="grid gap-1.5 text-xs text-muted-foreground">
                    <Bar label="Open roles" value={item.demand} max={maxDemand} className="bg-cyan-500 dark:bg-[#58a6ff]" />
                    <Bar label="Talent" value={item.supply} max={maxDemand} className="bg-zinc-400 dark:bg-zinc-500" />
                  </div>
                </button>
              )
            })}
          </CardContent>
        </Card>
      </BlurFade>

      <BlurFade inView delay={0.3}>
        <div className="flex flex-wrap items-end gap-4 rounded-xl border bg-muted/30 p-4">
          <div className="grid gap-2">
            <Label htmlFor="explore-state">State</Label>
            <Select value={state} onValueChange={setState}>
              <SelectTrigger id="explore-state" className="w-52"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All states</SelectItem>
                {data.states.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="explore-niche">Niche</Label>
            <Select value={niche} onValueChange={setNiche}>
              <SelectTrigger id="explore-niche" className="w-52"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All niches</SelectItem>
                {data.niches.map((n) => <SelectItem key={n.name} value={n.name}>{n.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {(state !== "all" || niche !== "all") && (
            <Button variant="ghost" onClick={() => { setState("all"); setNiche("all") }}>Clear filters</Button>
          )}
        </div>
      </BlurFade>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><CalendarDays className="size-4" /> Upcoming events <Count n={upcoming.length} /></CardTitle>
            <CardDescription>Verified events, including ones contributors report.</CardDescription>
          </CardHeader>
          <CardContent>
            <List empty="No matching events. Try another state or niche.">
              {upcoming.map((event) => (
                <Row key={event.id} title={event.title} meta={`${dateLabel(event.date)} · ${event.state} · ${event.type}`} chips={[event.niche, event.price || "Free"]} onOpen={() => showEvent(event)} action="Details" />
              ))}
            </List>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Users className="size-4" /> Communities <Count n={communities.length} /></CardTitle>
            <CardDescription>Groups you can join to learn alongside others.</CardDescription>
          </CardHeader>
          <CardContent>
            <List empty="No matching communities. Try another state or niche.">
              {communities.map((community) => (
                <Row key={community.title} title={community.title} meta={`${community.platform} · ${community.location}`} chips={[community.niche]} onOpen={() => showCommunity(community)} action="About" />
              ))}
            </List>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><GraduationCap className="size-4" /> Where to learn <Count n={institutions.length} /></CardTitle>
          <CardDescription>Universities and colleges teaching each niche.</CardDescription>
        </CardHeader>
        <CardContent>
          {institutions.length ? (
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {institutions.map((item) => (
                <li key={item.name} className="grid gap-1.5 rounded-lg border p-3">
                  <p className="text-sm font-medium">{item.name}</p>
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><MapPin className="size-3.5" />{item.type} · {item.state}</p>
                  <div className="flex flex-wrap gap-1 pt-1">
                    {item.niches.map((n) => <Badge key={n} variant="secondary" className={cn("font-normal", n === niche && "ring-1 ring-cyan-500")}>{n}</Badge>)}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No listed institutions match. Try another state or niche.</p>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!detail} onOpenChange={(open) => !open && setDetail(null)}>
        <DialogContent className="gap-4 p-6 sm:max-w-lg">
          <DialogHeader className="pr-6">
            <DialogTitle>{detail?.title}</DialogTitle>
            <DialogDescription>{detail?.meta}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap gap-1.5">{detail?.chips.map((c) => <Badge key={c} variant="outline" className="font-normal">{c}</Badge>)}</div>
          <p className="text-sm">{detail?.body}</p>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function Bar({ label, value, max, className }: { label: string; value: number; max: number; className: string }) {
  return (
    <div className="grid grid-cols-[64px_1fr_auto] items-center gap-2">
      <span>{label}</span>
      <span className="h-1.5 overflow-hidden rounded-full bg-muted">
        <span className={cn("block h-full rounded-full", className)} style={{ width: `${(value / max) * 100}%` }} />
      </span>
      <NumberTicker value={value} className="w-10 text-right text-xs tabular-nums text-foreground" />
    </div>
  )
}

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

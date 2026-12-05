// "Evidence behind the numbers": what sits behind the selected region's figures on the map.
// Sample mode is a port of renderExploreEvidence() in the old prototype's app.js (illustrative postings, profiles, institutions);
// live mode lists the real postings counted for the selection.
import { useState, type ReactNode } from "react"
import { Building2, CalendarDays, Search } from "lucide-react"

import type { EventItem, Institution, MarketPosting, StaticData, SupplyStatus } from "@/lib/api"
import { dateLabel } from "@/lib/format"
import { exploreHash, exploreHex, exploreNicheColors, type Counts } from "@/lib/explore-map/helpers"
import { explorePeriods, samplePostings } from "@/lib/explore-data"
import { cn } from "@/lib/utils"
import { JobCard } from "@/components/job"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { MagicCard } from "@/components/ui/magic-card"
import { NumberTicker } from "@/components/ui/number-ticker"

export interface Place {
  /** Region id: "all", a state name or a district id. */
  id: string
  /** State the region is in ("all" for Malaysia). */
  state: string
  /** Shown name: "Malaysia", a state, or "District, State". */
  label: string
  /** District name, when a district is selected. */
  district?: string
}

const sum = (rows: Counts[], key: keyof Counts, nicheIndex: number) =>
  (nicheIndex >= 0 ? [rows[nicheIndex]] : rows).reduce((total, row) => total + row[key], 0)

// Demand and Supply each sit in their own box, tinted like the map's demand (amber) and supply (teal) colours, so the
// two halves of the evidence read as separate. In dark mode Demand is blue: the dark amber tint read as red.
const PANEL = "grid content-start gap-3 overflow-hidden rounded-xl border px-4 pb-4"
const PANEL_TONE = {
  demand: "border-amber-200 dark:border-blue-900/70",
  supply: "border-teal-200 dark:border-teal-900/70",
}
const PANEL_HEAD = "-mx-4 mb-1 flex items-center gap-2 border-b px-4 py-2.5 text-sm font-semibold"
const PANEL_HEAD_TONE = {
  demand: "border-amber-200 bg-amber-50 dark:border-blue-900/70 dark:bg-blue-950/40",
  supply: "border-teal-200 bg-teal-50 dark:border-teal-900/70 dark:bg-teal-950/40",
}
const PANEL_DOT = { demand: "bg-amber-500 dark:bg-blue-400", supply: "bg-teal-500" }

export function SampleEvidence({ data, events, place, rows, previous, period, nicheIndex, onEvent }: {
  data: StaticData
  events: EventItem[]
  place: Place
  rows: Counts[]
  previous: Counts[] | null
  period: number
  nicheIndex: number
  onEvent: (event: EventItem) => void
}) {
  const names = data.niches.map((n) => n.name)
  const niche = nicheIndex >= 0 ? names[nicheIndex] : null
  const openings = sum(rows, "demand", nicheIndex)
  const profiles = sum(rows, "supply", nicheIndex)
  const change = (now: number, before: number | null) =>
    before ? `${now >= before ? "+" : "−"}${Math.abs(Math.round(((now - before) / before) * 100))}%` : "—"
  const vs = previous ? `vs ${explorePeriods[period - 1]}` : "first quarter shown"
  const topNiche = names[rows.reduce((best, row, index) => (row.demand > rows[best].demand ? index : best), 0)]
  const submissions = previous ? Math.max(0, profiles - sum(previous, "supply", nicheIndex)) + Math.round(profiles * 0.06) : Math.round(profiles * 0.1)
  const submitted = events.filter((event) => (!niche || event.niche === niche) && (place.state === "all" || event.state === place.state)).length
  const postings = samplePostings(place.id, place.district || (place.state === "all" ? "Kuala Lumpur" : place.state), rows, nicheIndex, Math.min(4, openings), period, names)
  const supplyRows = names
    .map((name, index) => ({ name, color: exploreNicheColors[index], now: rows[index].supply, added: previous ? rows[index].supply - previous[index].supply : null }))
    .filter((_, index) => nicheIndex < 0 || index === nicheIndex)
    .sort((a, b) => b.now - a.now)
  const maxSupply = Math.max(1, ...supplyRows.map(({ now }) => now))

  return (
    <div className="grid items-start gap-4 md:grid-cols-2">
      <section className={cn(PANEL, PANEL_TONE.demand)}>
        <h4 className={cn(PANEL_HEAD, PANEL_HEAD_TONE.demand)}>
          <span aria-hidden className={cn("size-2 rounded-full", PANEL_DOT.demand)} />
          Demand <span className="font-normal text-muted-foreground">· job openings</span>
        </h4>
        <Stats>
          <Stat value={openings} label="open roles" />
          <Stat text={change(openings, previous && sum(previous, "demand", nicheIndex))} label={vs} />
          <Stat text={niche || topNiche} label={niche ? "niche" : "top hiring niche"} small />
        </Stats>
        <Label>Sample job postings</Label>
        {postings.length ? (
          <ul className="divide-y">
            {postings.map((job, index) => (
              <li key={index} className="flex items-center justify-between gap-3 py-2 text-[13px]">
                <div className="grid min-w-0 gap-0.5">
                  <strong className="font-medium">{job.title}</strong>
                  <span className="text-xs text-muted-foreground">{job.company} · {job.place} · {job.mode}</span>
                  <span className="text-xs text-muted-foreground">{job.salary} · {job.niche}</span>
                </div>
                <span className="shrink-0 text-xs text-muted-foreground">{job.posted}</span>
              </li>
            ))}
          </ul>
        ) : (
          <Muted>No open roles for this selection.</Muted>
        )}
        <Muted>Illustrative postings sized to the region's openings.</Muted>
      </section>

      <section className={cn(PANEL, PANEL_TONE.supply)}>
        <h4 className={cn(PANEL_HEAD, PANEL_HEAD_TONE.supply)}>
          <span aria-hidden className={cn("size-2 rounded-full", PANEL_DOT.supply)} />
          Supply <span className="font-normal text-muted-foreground">· talent and activity</span>
        </h4>
        <Stats>
          <Stat value={profiles} label="profiles" />
          <Stat value={submissions} label="profile submissions this quarter" />
          <Stat value={submitted} label="event submissions" />
        </Stats>
        <Label>Profiles by niche</Label>
        <ul className="grid gap-2">
          {supplyRows.map(({ name, color, now, added }) => (
            <li key={name} className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_84px] items-center gap-2.5 text-[13px]">
              <span className="flex items-center gap-1.5 truncate"><Swatch color={color} />{name}</span>
              <span className="h-2 overflow-hidden rounded-full bg-muted">
                <span className="block h-full rounded-full" style={{ width: `${(now / maxSupply) * 100}%`, background: exploreHex(color) }} />
              </span>
              <span className="text-right font-semibold tabular-nums">
                {now.toLocaleString()}
                {added !== null && <em className="ml-1 text-[11px] font-medium text-muted-foreground">{added >= 0 ? "+" : "−"}{Math.abs(added)}</em>}
              </span>
            </li>
          ))}
        </ul>
        <Muted>Numbers in italics are the change since {previous ? explorePeriods[period - 1] : "the previous quarter"}.</Muted>
        <RegionEvents events={events} place={place} niche={niche} onEvent={onEvent} />
        <RegionInstitutions institutions={data.institutions} place={place} niche={niche} profiles={profiles} />
      </section>
    </div>
  )
}

export interface LiveSupply {
  /** null when the supply feed isn't available (backend error) or hasn't loaded yet. */
  status: SupplyStatus | null
  /** GitHub developers in the region across all languages (districts: estimated from the workforce share). */
  developers: number | null
  /** Developers in the selected niche (null: not measurable on GitHub, or no data). */
  nicheDevelopers: number | null
  /** OpenDOSM employed workforce: the region's figure for the timeline's quarter, its label, and a 12-quarter series
   * (state/national). */
  workforce: number | null
  workforceLabel: string
  series: { quarters: string[]; values: (number | null)[]; label: string } | null
  /** The timeline's quarter, an index into series.quarters. */
  quarter: number
}

export function LiveEvidence({ data, events, place, nicheIndex, postings, demandOn, supply, onEvent }: {
  data: StaticData
  events: EventItem[]
  place: Place
  nicheIndex: number
  postings: MarketPosting[]
  /** Live postings are available (SERPAPI_KEY set and the market loaded). */
  demandOn: boolean
  supply: LiveSupply
  onEvent: (event: EventItem) => void
}) {
  const niche = nicheIndex >= 0 ? data.niches[nicheIndex].name : null
  return (
    <div className="grid items-start gap-4 md:grid-cols-2">
      <section className={cn(PANEL, PANEL_TONE.demand)}>
        <h4 className={cn(PANEL_HEAD, PANEL_HEAD_TONE.demand)}>
          <span aria-hidden className={cn("size-2 rounded-full", PANEL_DOT.demand)} />
          Demand <span className="font-normal text-muted-foreground">· live job postings</span>
        </h4>
        {demandOn ? (
          <LivePostings postings={postings} niche={niche} place={place} />
        ) : (
          <Muted>Live postings are off: they need SERPAPI_KEY in backend/.env. Supply on the right is still live.</Muted>
        )}
        <RegionEvents events={events} place={place} niche={niche} onEvent={onEvent} />
        <RegionInstitutions institutions={data.institutions} place={place} niche={niche} />
      </section>
      <section className={cn(PANEL, PANEL_TONE.supply)}>
        <h4 className={cn(PANEL_HEAD, PANEL_HEAD_TONE.supply)}>
          <span aria-hidden className={cn("size-2 rounded-full", PANEL_DOT.supply)} />
          Supply <span className="font-normal text-muted-foreground">· developers and workforce</span>
        </h4>
        <SupplyEvidence supply={supply} niche={niche} place={place} />
      </section>
    </div>
  )
}

function LivePostings({ postings, niche, place }: { postings: MarketPosting[]; niche: string | null; place: Place }) {
  const [query, setQuery] = useState("")
  const [shown, setShown] = useState(4)
  const counts = new Map<string, number>()
  for (const posting of postings) counts.set(posting.niche!, (counts.get(posting.niche!) || 0) + 1)
  const topNiche = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0]
  const companies = new Set(postings.map((p) => p.company)).size
  const needle = query.trim().toLowerCase()
  const matching = needle ? postings.filter((p) => `${p.title} ${p.company} ${p.location}`.toLowerCase().includes(needle)) : postings
  return (
    <>
      <Stats>
        <Stat value={postings.length} label="postings found" />
        <Stat value={companies} label="hiring companies" />
        <Stat text={niche || topNiche || "—"} label={niche ? "niche" : "top hiring niche"} small />
      </Stats>
      <div className="flex items-center justify-between gap-3 pt-1">
        <Label>Postings</Label>
        {postings.length > 3 && (
          <div className="relative w-44">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter postings" aria-label="Filter postings" className="h-8 pl-8 text-xs" />
          </div>
        )}
      </div>
      {matching.length ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {matching.slice(0, shown).map((posting) => (
            <JobCard key={posting.key} job={posting} badge={posting.niche && <Badge variant="secondary" className="font-normal">{posting.niche}</Badge>} />
          ))}
        </div>
      ) : (
        <Muted>{postings.length ? "No postings match that filter." : `No live postings found for ${niche || "tech roles"} in ${place.label}.`}</Muted>
      )}
      {matching.length > shown && (
        <Button variant="outline" size="sm" className="justify-self-start" onClick={() => setShown((n) => n + 6)}>
          Show more ({matching.length - shown} left)
        </Button>
      )}
      <Muted>
        A sample of live Google Jobs listings, not every opening in the market.
        {place.district && " A posting counts for a district only when its location names it."}
      </Muted>
    </>
  )
}

function SupplyEvidence({ supply, niche, place }: { supply: LiveSupply; niche: string | null; place: Place }) {
  const status = supply.status
  const github = status?.github
  const workforce = status?.workforce
  if (!status) return <Muted>Loading developer and workforce figures…</Muted>
  const languages = niche ? status.niche_languages[niche] : undefined
  const perWorkers = supply.developers != null && supply.workforce ? (supply.developers / supply.workforce) * 100000 : null
  const estimate = place.district ? " (estimate)" : ""
  const ict = workforce?.ict
  const ictShare = ict?.info_comm_employees && ict.formal_employees ? (ict.info_comm_employees / ict.formal_employees) * 100 : null
  const values = supply.series?.values.filter((v): v is number => v != null) ?? []
  const first = values[0]
  const last = supply.series?.values[supply.quarter] ?? null
  const yearAgo = supply.series && supply.quarter >= 4 ? supply.series.values[supply.quarter - 4] : null

  return (
    <>
      <Stats>
        <Stat value={supply.developers ?? undefined} text={supply.developers == null ? "—" : undefined} label={`GitHub developers${estimate}`} />
        <Stat value={supply.workforce ?? undefined} text={supply.workforce == null ? "—" : undefined} label={supply.workforceLabel} />
        <Stat text={perWorkers == null ? "—" : perWorkers.toFixed(perWorkers < 10 ? 1 : 0)} label="developers per 100k workers" />
      </Stats>
      {status.status === "refreshing" && status.progress && (
        <Muted>
          Counting GitHub developers: {status.progress.done} of {status.progress.total} searches
          {github?.token ? "" : " (about 10 a minute without GITHUB_TOKEN)"}…
        </Muted>
      )}

      {niche && (
        <p className="text-[13px]">
          {languages === null ? (
            <>GitHub can't measure <strong>{niche}</strong>: no programming language marks this work, so it has no developer count.</>
          ) : (
            <>
              <strong>{supply.nicheDevelopers?.toLocaleString() ?? "—"}</strong> {niche} developers{estimate}: profiles whose main language is{" "}
              {languages?.join(", ")}.
            </>
          )}
        </p>
      )}

      {supply.series && values.length > 1 && (
        <>
          <Label icon={<Building2 className="size-3.5" />}>Employed workforce · {supply.series.label}</Label>
          <WorkforceChart quarters={supply.series.quarters} values={supply.series.values} current={supply.quarter} />
          <Muted>
            {supply.quarter > 0
              ? `${supply.series.quarters[0]} → ${supply.series.quarters[supply.quarter]}: ${first?.toLocaleString()} → ${last?.toLocaleString() ?? "—"} employed`
              : `${supply.series.quarters[0]}: ${last?.toLocaleString() ?? "—"} employed`}
            {yearAgo && last ? ` (${last >= yearAgo ? "+" : "−"}${Math.abs(((last - yearAgo) / yearAgo) * 100).toFixed(1)}% in a year)` : ""}.
            {place.district && ` Quarterly figures are for ${place.state}; the district figure is ${workforce?.district_year}.`}
          </Muted>
        </>
      )}

      {ict?.info_comm_employees && (
        <p className="rounded-lg border bg-muted/40 p-3 text-[13px]">
          <strong>{ict.info_comm_employees.toLocaleString()}</strong> people work in information &amp; communication in Malaysia's formal sector
          {ictShare != null && <> ({ictShare.toFixed(1)}% of formal employees)</>}, {monthLabel(ict.month)}. OpenDOSM doesn't publish this by
          state.
        </p>
      )}

      <Muted>
        Developers: GitHub accounts whose profile location names {place.state === "all" ? "a Malaysian state" : place.state}
        {github?.terms[place.state]?.length ? ` (${github.terms[place.state].join(", ")})` : ""}; niches by main repository language.
        A proxy for people who show their work publicly, not a census.
        {place.district && " District developer counts share out the state's count by the district's workforce."} Workforce: OpenDOSM
        Labour Force Survey via data.gov.my.
      </Muted>
      {status.warnings.map((warning) => <Muted key={warning}>{warning}</Muted>)}
    </>
  )
}

const monthLabel = (month: string | null | undefined) =>
  month ? new Date(`${month}-15`).toLocaleDateString("en-MY", { month: "long", year: "numeric" }) : "latest month"

function WorkforceChart({ quarters, values, current }: { quarters: string[]; values: (number | null)[]; current: number }) {
  const present = values.filter((v): v is number => v != null)
  const min = Math.min(...present)
  const max = Math.max(...present)
  const floor = min - (max - min) * 0.6 // start the axis below the minimum so changes are visible but not exaggerated
  return (
    <div className="grid gap-1">
      <div className="flex h-20 items-end gap-1" role="img" aria-label={`Employed workforce from ${quarters[0]} to ${quarters.at(-1)}`}>
        {values.map((value, index) => (
          <span
            key={quarters[index]}
            title={`${quarters[index]}: ${value?.toLocaleString() ?? "no data"}`}
            className={cn("flex-1 rounded-t-sm bg-teal-500/70 dark:bg-teal-400/60", index === current && "bg-teal-500 ring-2 ring-teal-500/40 dark:bg-teal-400")}
            style={{ height: value == null || max === floor ? "2px" : `${Math.max(4, ((value - floor) / (max - floor)) * 100)}%` }}
          />
        ))}
      </div>
      <div className="flex justify-between text-[10px] text-muted-foreground tabular-nums">
        <span>{quarters[0]}</span>
        <span>{quarters.at(-1)}</span>
      </div>
    </div>
  )
}

function RegionEvents({ events, place, niche, onEvent }: { events: EventItem[]; place: Place; niche: string | null; onEvent: (event: EventItem) => void }) {
  const fits = (event: EventItem) => !niche || event.niche === niche
  const local = events.filter((event) => fits(event) && (place.state === "all" || event.state === place.state))
  const online = place.state === "all" ? [] : events.filter((event) => fits(event) && event.state === "Online")
  const shown = local.length ? local.slice(0, 4) : online.slice(0, 3)
  return (
    <>
      <Label icon={<CalendarDays className="size-3.5" />}>Events building skills here</Label>
      {shown.length ? (
        <>
          {!local.length && <Muted>No events listed in {place.state} yet. Online events are open to everyone:</Muted>}
          <ul className="divide-y">
            {shown.map((event) => (
              <li key={event.id} className="flex items-center justify-between gap-3 py-2 text-[13px]">
                <div className="grid min-w-0 gap-0.5">
                  <strong className="font-medium">{event.title}</strong>
                  <span className="text-xs text-muted-foreground">{dateLabel(event.date)} · {event.state} · {event.type} · {event.niche}</span>
                </div>
                <Button size="sm" variant="outline" onClick={() => onEvent(event)}>Details</Button>
              </li>
            ))}
          </ul>
          {local.length > shown.length && <Muted>+{local.length - shown.length} more in the community directory below.</Muted>}
        </>
      ) : (
        <Muted>No upcoming events listed{place.state === "all" ? "" : ` in ${place.state}`} for this niche.</Muted>
      )}
    </>
  )
}

// Institutions in the region that teach the niche. With sample figures, profiles are shared out by how many of the
// shown niches each one teaches (about 70% of profiles list an institution); the counts are illustrative.
function RegionInstitutions({ institutions, place, niche, profiles }: { institutions: Institution[]; place: Place; niche: string | null; profiles?: number }) {
  const matching = institutions.filter((item) => (place.state === "all" || item.state === place.state) && (!niche || item.niches.includes(niche)))
  const weights = matching.map((item) => (niche ? 1 : item.niches.length) * (0.6 + 0.8 * exploreHash(item.name)))
  const total = weights.reduce((a, b) => a + b, 0) || 1
  const linked = matching
    .map((item, index) => ({ ...item, profiles: profiles === undefined ? 0 : Math.round((profiles * 0.7 * weights[index]) / total) }))
    .sort((a, b) => b.profiles - a.profiles)
    .slice(0, place.state === "all" ? 6 : 5)
  return (
    <>
      <Label icon={<Building2 className="size-3.5" />}>{profiles === undefined ? "Institutions teaching this" : "Institutions supplying talent"}</Label>
      {linked.length ? (
        <>
          <ul className="divide-y">
            {linked.map((item) => (
              <li key={item.name} className="flex items-center justify-between gap-3 py-2 text-[13px]">
                <div className="grid min-w-0 gap-0.5">
                  <strong className="font-medium">{item.name}</strong>
                  <span className="text-xs text-muted-foreground">{item.type} · {item.state}</span>
                  <span className="text-xs text-muted-foreground">{item.niches.join(", ")}</span>
                </div>
                {profiles !== undefined && (
                  <span className="grid shrink-0 justify-items-end">
                    <strong className="tabular-nums">{item.profiles.toLocaleString()}</strong>
                    <span className="text-[11px] text-muted-foreground">profiles</span>
                  </span>
                )}
              </li>
            ))}
          </ul>
          {profiles !== undefined && <Muted>Profile counts per institution are illustrative.</Muted>}
        </>
      ) : (
        <Muted>
          No listed institutions{place.state === "all" ? "" : ` in ${place.state}`} teach this niche
          {profiles !== undefined && ", so local profiles are self-taught or trained elsewhere"}.
        </Muted>
      )}
    </>
  )
}

const Stats = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-3 gap-2">{children}</div>

function Stat({ value, text, label, small }: { value?: number; text?: string; label: string; small?: boolean }) {
  return (
    <MagicCard className="rounded-lg" gradientColor="var(--brand-glow)" gradientFrom="var(--brand-from)" gradientTo="var(--brand-to)">
      <div className="grid gap-0.5 px-3 py-2">
        {value !== undefined ? (
          value > 0 ? <NumberTicker value={value} className="text-base font-semibold tabular-nums" /> : <strong className="text-base font-semibold tabular-nums">0</strong>
        ) : (
          <strong className={cn("font-semibold", small ? "text-[13px] leading-snug" : "text-base tabular-nums")}>{text}</strong>
        )}
        <span className="text-[11px] leading-tight text-muted-foreground">{label}</span>
      </div>
    </MagicCard>
  )
}

const Swatch = ({ color }: { color: number }) => (
  <i aria-hidden="true" className="inline-block size-2.5 shrink-0 rounded-[3px]" style={{ background: exploreHex(color) }} />
)
export { Swatch }

function Label({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  return <p className="flex items-center gap-1.5 pt-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">{icon}{children}</p>
}
const Muted = ({ children }: { children: ReactNode }) => <p className="text-xs text-muted-foreground">{children}</p>

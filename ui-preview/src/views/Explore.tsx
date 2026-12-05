// Explore: the Malaysia job map, the evidence behind its numbers, a list view of the same figures, and the community
// directory. Same layout as frontend/ (map card → evidence → directory). The figures follow the Live API toggle:
// live = demand counted from real postings (GET /api/market); off or offline = the illustrative sample from frontend/.
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react"
import { CalendarDays, Info, Maximize2, Minimize2, Minus, Pause, Play, Plus, RefreshCw, RotateCcw, Search, Users } from "lucide-react"

import { api, type Community, type EventItem, type MarketStatus, type StaticData, type SupplyStatus } from "@/lib/api"
import { dateLabel, today } from "@/lib/format"
import { LIVE_LABELS, SAMPLE_LABELS, exploreComposition, exploreFormat, exploreHex, exploreMetricValue, exploreNicheColors, exploreRow, exploreScales, exploreSigned, exploreStacked, type Metric } from "@/lib/explore-map/helpers"
import { prepareExploreGeometry, type ExploreGeometry, type ExploreScene } from "@/lib/explore-map/scene"
import { LATEST_PERIOD, allocateSampleDistricts, districtWorkforce, explorePeriods, liveRows, postingsFor, sampleHistory, shareRows, totalDevelopers } from "@/lib/explore-data"
import { cn } from "@/lib/utils"
import { ExploreMap } from "@/components/explore/ExploreMap"
import { LiveEvidence, SampleEvidence, Swatch, type LiveSupply, type Place } from "@/components/explore/Evidence"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { BlurFade } from "@/components/ui/blur-fade"

type Detail = { title: string; meta: string; body: string; chips: string[] }
const POLL_MS = 4000
const LIVE_METRICS: Metric[] = ["supply", "demand", "gap"]
const dayLabel = (seconds: number) => new Date(seconds * 1000).toLocaleDateString("en-MY", { day: "numeric", month: "short" })

/** Loads a backend feed while `enabled`, and polls it while the backend reports it's refreshing. */
function useFeed<T extends { status: string }>(load: () => Promise<T>, enabled: boolean) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reloads, setReloads] = useState(0)
  useEffect(() => {
    if (!enabled) return
    let gone = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const fetchOnce = () =>
      load()
        .then((body) => {
          if (gone) return
          setData(body)
          setError(null)
          if (body.status === "refreshing") timer = setTimeout(fetchOnce, POLL_MS)
        })
        .catch((reason: Error) => !gone && setError(reason.message))
    fetchOnce()
    return () => {
      gone = true
      clearTimeout(timer)
    }
  }, [load, enabled, reloads])
  return { data, error, reload: () => setReloads((n) => n + 1) }
}

export function Explore({ data, events, live, active, notify }: {
  data: StaticData
  events: EventItem[]
  live: boolean
  /** Explore is the visible view. The map (three.js + boundaries) loads the first time it is. */
  active: boolean
  notify: (message: string) => void
}) {
  const niches = useMemo(() => data.niches.map((n) => n.name), [data.niches])
  const publicEvents = useMemo(
    () => events.filter((e) => e.status === "verified" && e.date >= today()).sort((a, b) => a.date.localeCompare(b.date)),
    [events],
  )

  // ---- Map geometry (lazy) ----
  const [geometry, setGeometry] = useState<ExploreGeometry | null>(null)
  const [geometryFailed, setGeometryFailed] = useState(false)
  const wanted = useRef(false)
  useEffect(() => {
    if (!active || wanted.current) return
    wanted.current = true
    import("@/lib/explore-map/boundaries.js")
      .then(({ exploreBoundaryData }) => setGeometry(prepareExploreGeometry(exploreBoundaryData)))
      .catch((error) => {
        console.warn("Explore boundaries failed to load", error)
        setGeometryFailed(true)
      })
  }, [active])

  // ---- Live feeds (only with Live API on): demand = job postings, supply = GitHub developers + OpenDOSM workforce ----
  const marketFeed = useFeed(api.getMarket, live && active)
  const supplyFeed = useFeed(api.getSupply, live && active)
  const market: MarketStatus | null = marketFeed.data
  const supply: SupplyStatus | null = supplyFeed.data
  const [refreshing, setRefreshing] = useState<"market" | "supply" | null>(null)
  async function refresh(feed: "market" | "supply") {
    setRefreshing(feed)
    try {
      await (feed === "market" ? api.refreshMarket() : api.refreshSupply())
      ;(feed === "market" ? marketFeed : supplyFeed).reload()
    } catch (error) {
      notify((error as Error).message)
    } finally {
      setRefreshing(null)
    }
  }
  const demandOn = !!market && market.status !== "disabled" && !marketFeed.error
  const supplyOn = !!supply && supply.status !== "empty" && !supplyFeed.error
  const pending = (!market && !marketFeed.error) || (!supply && !supplyFeed.error)
  const workforce = supplyOn ? supply!.workforce : null
  const mode: "live" | "sample" = live && (demandOn || supplyOn || pending) ? "live" : "sample"
  const postings = useMemo(() => (mode === "live" && demandOn ? market?.postings ?? [] : []), [mode, demandOn, market])
  const labels = mode === "live" ? LIVE_LABELS : SAMPLE_LABELS
  const unmeasured = useMemo(
    () => new Set(mode === "live" ? niches.flatMap((name, index) => (supply?.niche_languages[name] === null ? [index] : [])) : []),
    [mode, niches, supply],
  )

  // ---- Figures ----
  // Timeline: sample mode only (12 illustrative quarters). Live figures are today's snapshot (GitHub and job postings
  // have no history), so live mode has no timeline.
  const [period, setPeriod] = useState(LATEST_PERIOD)
  const [playing, setPlaying] = useState(false)
  const [selected, setSelected] = useState("all")
  const [niche, setNiche] = useState("all")
  const [sampleMetric, setSampleMetric] = useState<Metric>("gap")
  const [liveMetric, setLiveMetric] = useState<Metric>("supply")
  const liveAvailable: Record<Metric, boolean> = { supply: supplyOn || pending, demand: demandOn || pending, gap: (supplyOn && demandOn) || pending }
  const metric: Metric =
    mode === "sample" ? sampleMetric : liveAvailable[liveMetric] ? liveMetric : LIVE_METRICS.find((m) => liveAvailable[m]) ?? "supply"
  const setMetric = (value: Metric) => (mode === "sample" ? setSampleMetric(value) : setLiveMetric(value))
  const nicheIndex = niches.indexOf(niche)

  const sample = useMemo(() => {
    const history = sampleHistory(data.niches, data.states)
    if (geometry) allocateSampleDistricts(history, geometry)
    return history
  }, [data.niches, data.states, geometry])
  const liveFigures = useMemo(() => {
    const rows = liveRows(postings, supplyOn ? supply : null, niches, data.states, geometry)
    return { rows, history: [rows] }
  }, [postings, supplyOn, supply, niches, data.states, geometry])
  const rows = mode === "live" ? liveFigures.rows : sample[period]
  const counts = rows.get(selected) ?? rows.get("all")!
  const previous = mode === "sample" && period > 0 ? sample[period - 1].get(selected) ?? null : null
  // What the map, key and list draw: live gap compares shares of Malaysia's totals, not raw counts in different units.
  const liveGap = useMemo(() => shareRows(liveFigures.rows, unmeasured, nicheIndex), [liveFigures.rows, unmeasured, nicheIndex])
  const mapRows = mode === "live" && metric === "gap" ? liveGap : rows
  const mapHistory = mode === "live" ? [mapRows] : sample
  const mapCounts = mapRows.get(selected) ?? mapRows.get("all")!

  useEffect(() => {
    if (!playing || period >= LATEST_PERIOD) return
    const timer = setTimeout(() => {
      setPeriod(period + 1)
      if (period + 1 >= LATEST_PERIOD) setPlaying(false)
    }, 900)
    return () => clearTimeout(timer)
  }, [playing, period])
  function togglePlay() {
    if (playing) return setPlaying(false)
    if (period >= LATEST_PERIOD) setPeriod(0)
    setPlaying(true)
  }

  const district = geometry?.districts.get(selected)
  const state = district?.state ?? selected
  const place: Place = {
    id: selected,
    state,
    label: district ? `${district.name}, ${district.state}` : selected === "all" ? "Malaysia" : selected,
    district: district?.name,
  }
  const regionNote = district
    ? mode === "live"
      ? `${metric === "demand" ? "" : `Developers are estimated: ${district.state}'s GitHub count × this district's share of its workforce (OpenDOSM). `}Postings count here only when their location names ${district.name}.`
      : `Illustrative district estimate. Listings cover ${district.state} and online.`
    : geometry && selected !== "all" && !geometry.states.has(selected)
      ? "This territory has no separate outline in the reference."
      : ""
  const scope = [place.label, niche === "all" ? "All niches" : niche, mode === "live" ? "Live data" : explorePeriods[period]].join(" · ")

  // ---- Map controls ----
  const [scene, setScene] = useState<ExploreScene | null>(null)
  const card = useRef<HTMLDivElement>(null)
  const fullscreen = useFullscreen(card)

  // ---- Directory dialog ----
  const [detail, setDetail] = useState<Detail | null>(null)
  const showEvent = (event: EventItem) =>
    setDetail({ title: event.title, meta: `${event.type} · ${dateLabel(event.date)} · ${event.state}`, body: event.description, chips: [event.niche, event.price || "Free"] })
  const showCommunity = (community: Community) =>
    setDetail({ title: community.title, meta: `${community.platform} · ${community.location}`, body: community.description, chips: [community.niche] })

  const total = (key: "demand" | "supply") => (nicheIndex >= 0 ? counts[nicheIndex][key] : counts.reduce((sum, row) => sum + row[key], 0))
  const unplaced = mode === "live" ? postings.filter((p) => p.niche && !p.state).length : 0
  const nicheUnmeasured = nicheIndex >= 0 && unmeasured.has(nicheIndex)

  // Live supply for the selected region: developers (all languages), the niche's developers, OpenDOSM workforce.
  const districtEmployed = useMemo(() => districtWorkforce(geometry, workforce), [geometry, workforce])
  const liveSupply: LiveSupply = (() => {
    const series = workforce
      ? state === "all"
        ? { quarters: workforce.quarters, values: workforce.national, label: "Malaysia" }
        : workforce.states[state]
          ? { quarters: workforce.quarters, values: workforce.states[state], label: state }
          : null
      : null
    const employed = district ? districtEmployed.get(district.id) ?? null : series?.values.at(-1) ?? null
    const when = district ? `${workforce?.district_year ?? ""}` : workforce?.quarters.at(-1) ?? ""
    return {
      status: supplyOn ? supply : null,
      developers: supplyOn ? totalDevelopers(supply, geometry, selected) : null,
      nicheDevelopers: nicheIndex >= 0 && !nicheUnmeasured && supply?.github ? counts[nicheIndex].supply : null,
      workforce: employed,
      workforceLabel: `employed workforce${when ? `, ${when}` : ""} (OpenDOSM)`,
      series,
      quarter: (series?.quarters.length ?? 1) - 1,
    }
  })()
  // Live gap for the panel, from totals: the region's share of Malaysia's postings minus its share of its developers.
  const shareGap = (() => {
    const region = exploreRow(counts, nicheIndex)
    const national = exploreRow(rows.get("all")!, nicheIndex)
    return national.demand > 0 && national.supply > 0
      ? Math.round((region.demand / national.demand - region.supply / national.supply) * 1000) / 10
      : null
  })()

  return (
    <div className="grid gap-6">
      {live && mode === "sample" && (
        <Alert>
          <Info />
          <AlertTitle>Showing sample figures</AlertTitle>
          <AlertDescription>
            Live data couldn't load
            {marketFeed.error || supplyFeed.error ? ` (${[marketFeed.error, supplyFeed.error].filter(Boolean).join("; ")})` : ""}. The map uses
            illustrative supply and demand until it's available.
          </AlertDescription>
        </Alert>
      )}
      {mode === "live" && market && !demandOn && (
        <Alert>
          <Info />
          <AlertTitle>Live demand is off</AlertTitle>
          <AlertDescription>
            {market.message || marketFeed.error} Supply (GitHub developers and OpenDOSM workforce) is still live; Demand and Gap need job
            postings.
          </AlertDescription>
        </Alert>
      )}

      {/* Not inside BlurFade: its transform/filter would trap the fixed full-screen fallback inside the card. */}
      <Card
          ref={card}
          className={cn("explore-map gap-4", fullscreen.on && "is-fullscreen", fullscreen.expanded && "is-expanded")}
        >
          <CardHeader className="explore-map-head">
            <p className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
              Malaysia · {scene?.kind === "2d" ? "2D" : "3D"} map · {mode === "live" ? "Live data" : "Sample figures"}
            </p>
            <CardTitle className="text-lg">{mode === "live" ? "Developers & job demand by region" : "Supply & demand by region"}</CardTitle>
            <CardDescription className="explore-map-hint">
              {scene?.kind === "2d"
                ? "Drag to pan, scroll or use + and − to zoom. Select a region to show it on its own."
                : "Drag to rotate; right-drag or use two fingers to pan. Select a region to isolate it, then zoom in for districts."}
            </CardDescription>
          </CardHeader>

          <div className="explore-map-tools flex flex-wrap items-center gap-2 px-4">
            <div className="flex items-center gap-1.5" role="group" aria-label="Map controls">
              <Button variant="outline" size="icon-sm" aria-label="Zoom out" disabled={!scene} onClick={() => scene?.zoom(-1)}><Minus /></Button>
              <Button variant="outline" size="icon-sm" aria-label="Zoom in" disabled={!scene} onClick={() => scene?.zoom(1)}><Plus /></Button>
              <Button variant="outline" size="sm" disabled={!scene} onClick={() => scene?.reset()}><RotateCcw /> Reset view</Button>
              {selected !== "all" && <Button variant="ghost" size="sm" onClick={() => setSelected("all")}>Show all of Malaysia</Button>}
            </div>
            {mode === "live" && (
              <div className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-1.5 text-xs text-muted-foreground" aria-live="polite">
                <FeedStatus
                  label="Developers"
                  text={
                    supply?.status === "refreshing"
                      ? supply.progress
                        ? `counting ${supply.progress.done}/${supply.progress.total}`
                        : "loading…"
                      : supply?.github && !supply.github.complete
                        ? `partial: ${Object.keys(supply.github.states).length}/${data.states.length} states, retrying hourly`
                        : supply?.refreshed_at
                          ? `updated ${dayLabel(supply.refreshed_at)}`
                        : supplyFeed.error ? "unavailable" : supply ? "no data yet" : "loading…"
                  }
                  busy={refreshing === "supply" || supply?.status === "refreshing"}
                  onRefresh={supplyOn ? () => refresh("supply") : undefined}
                />
                <FeedStatus
                  label="Postings"
                  text={
                    !market ? (marketFeed.error ? "unavailable" : "loading…")
                      : !demandOn ? "off"
                      : market.status === "refreshing" ? "fetching…"
                      : market.refreshed_at ? `updated ${dayLabel(market.refreshed_at)} · ${market.searches_used} searches`
                      : "no snapshot yet"
                  }
                  busy={refreshing === "market" || market?.status === "refreshing"}
                  onRefresh={demandOn ? () => refresh("market") : undefined}
                />
              </div>
            )}
          </div>

          <div className="px-4 [.is-fullscreen_&]:contents">
            <ExploreMap
              geometry={geometry}
              failed={geometryFailed}
              niches={niches}
              labels={labels}
              unmeasured={unmeasured}
              rows={mapRows}
              history={mapHistory}
              selected={selected}
              metric={metric}
              nicheIndex={nicheIndex}
              onSelect={setSelected}
              onScene={setScene}
            >
              <button
                type="button"
                onClick={() => fullscreen.set(!fullscreen.on)}
                aria-pressed={fullscreen.on}
                aria-label={fullscreen.on ? "Exit full screen" : "Enter full screen"}
                className="absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-lg border border-[#234247] bg-[#12272ae0] px-2.5 py-1.5 text-xs font-semibold text-[#eaf4f3] backdrop-blur hover:border-[#6f8c8c] focus-visible:outline-2 focus-visible:outline-[#2dd4bf]"
              >
                {fullscreen.on ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
                {fullscreen.on ? "Exit" : "Full screen"}
              </button>
              {mode === "sample" && (
                <div
                  role="group"
                  aria-label="Timeline"
                  className="absolute bottom-3 left-1/2 flex w-[min(340px,calc(100%-24px))] -translate-x-1/2 items-center gap-3 rounded-full border border-[#234247] bg-[#12272ae0] py-1.5 pr-3.5 pl-1.5 text-xs font-semibold text-[#eaf4f3] backdrop-blur"
                >
                  <button
                    type="button"
                    onClick={togglePlay}
                    aria-pressed={playing}
                    aria-label={playing ? "Pause timeline" : "Play timeline"}
                    className="grid size-7 shrink-0 place-items-center rounded-full bg-[#234247] hover:bg-[#2d5258] focus-visible:outline-2 focus-visible:outline-[#2dd4bf]"
                  >
                    {playing ? <Pause className="size-3.5 fill-current" /> : <Play className="size-3.5 fill-current" />}
                  </button>
                  <Slider
                    min={0}
                    max={LATEST_PERIOD}
                    step={1}
                    value={[period]}
                    onValueChange={([value]) => {
                      setPlaying(false)
                      setPeriod(value)
                    }}
                    aria-label="Quarter"
                    className="[&_[data-slot=slider-range]]:bg-[#2dd4bf] [&_[data-slot=slider-track]]:bg-[#234247]"
                  />
                  <output className="min-w-14 text-right tabular-nums">{explorePeriods[period]}</output>
                </div>
              )}
            </ExploreMap>
          </div>

          <MapKey niches={niches} counts={mapCounts} metric={metric} nicheIndex={nicheIndex} unmeasured={unmeasured} />

          <div
            className={cn(
              "explore-map-panel mx-4 grid gap-5 rounded-xl border bg-muted/40 p-4",
              exploreStacked(nicheIndex, metric) ? "md:grid-cols-[1fr_1.1fr_1.35fr]" : "md:grid-cols-2",
            )}
          >
            <div className="grid content-start gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="explore-niche">Niche</Label>
                <Select value={niche} onValueChange={setNiche}>
                  <SelectTrigger id="explore-niche" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All niches</SelectItem>
                    {niches.map((n) => <SelectItem key={n} value={n}>{n}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <Tabs value={metric} onValueChange={(value) => setMetric(value as Metric)}>
                <TabsList aria-label="Map metric" className="w-full">
                  <TabsTrigger value="supply" disabled={mode === "live" && !liveAvailable.supply}>Supply</TabsTrigger>
                  <TabsTrigger value="demand" disabled={mode === "live" && !liveAvailable.demand}>Demand</TabsTrigger>
                  <TabsTrigger value="gap" disabled={mode === "live" && !liveAvailable.gap}>Gap</TabsTrigger>
                </TabsList>
              </Tabs>
              {mode === "live" && (
                <p className="text-xs text-muted-foreground">
                  {
                    {
                      supply: "GitHub profiles that list a location here, by main language. Cybersecurity has no language signal, so it isn't counted.",
                      demand: "Live Google Jobs postings for each niche, placed by their location.",
                      gap: "Each region's share of Malaysia's live postings minus its share of Malaysia's GitHub developers, in percentage points. Above 0: more openings than its developer base would suggest.",
                    }[metric]
                  }
                </p>
              )}
            </div>
            <div aria-live="polite" className="grid content-start gap-1">
              <p className="text-[10px] font-medium tracking-wider text-muted-foreground uppercase">
                {niche === "all" ? "All niches" : niche} · {mode === "live" ? "Live data" : explorePeriods[period]}
              </p>
              <h3 className="text-base font-semibold">{district?.name || place.label}</h3>
              {mode === "sample" ? (
                <dl className="mt-1 text-sm">
                  <Fact label="Profiles" value={total("supply").toLocaleString()} />
                  <Fact label="Openings" value={total("demand").toLocaleString()} />
                  <Fact label="Demand − supply" value={exploreSigned(total("demand") - total("supply"))} />
                </dl>
              ) : (
                <dl className="mt-1 text-sm">
                  <Fact
                    label={nicheIndex >= 0 ? "GitHub developers" : "GitHub developers (all languages)"}
                    value={
                      !supplyOn ? "—"
                        : nicheUnmeasured ? "not measurable"
                        : (nicheIndex >= 0 ? liveSupply.nicheDevelopers : liveSupply.developers)?.toLocaleString() ?? "—"
                    }
                  />
                  <Fact label="Live postings" value={demandOn ? total("demand").toLocaleString() : "—"} />
                  <Fact label="Gap (share of postings − share of developers)" value={demandOn && supplyOn && !nicheUnmeasured && shareGap != null ? `${exploreSigned(shareGap)} pts` : "—"} />
                  <Fact label="Employed workforce (OpenDOSM)" value={liveSupply.workforce?.toLocaleString() ?? "—"} />
                </dl>
              )}
              {regionNote && <p className="pt-1 text-xs text-muted-foreground">{regionNote}</p>}
              {mode === "live" && selected === "all" && unplaced > 0 && (
                <p className="pt-1 text-xs text-muted-foreground">{unplaced === 1 ? "1 posting only says" : `${unplaced} postings only say`} "Malaysia" or {unplaced === 1 ? "is" : "are"} remote: counted here, but on no state.</p>
              )}
            </div>
            {exploreStacked(nicheIndex, metric) && <Composition niches={niches} counts={mapCounts} metric={metric} labels={labels} unmeasured={unmeasured} />}
          </div>

          <p className="explore-map-credit px-4 text-[11px] text-muted-foreground">
            Reference boundaries:{" "}
            <a className="underline underline-offset-2" href="https://raw.githubusercontent.com/dosm-malaysia/data-open/main/datasets/geodata/administrative_1_state.geojson" target="_blank" rel="noopener noreferrer">DOSM (states)</a>{" "}
            and{" "}
            <a className="underline underline-offset-2" href="https://raw.githubusercontent.com/nullifye/malaysia.geojson/master/malaysia.district.geojson" target="_blank" rel="noopener noreferrer">Malaysia GeoJSON (districts)</a>.{" "}
            {mode === "live" ? (
              <>
                Supply: GitHub user search (profiles that list a location; niche by main language) and OpenDOSM Labour Force Survey via{" "}
                <a className="underline underline-offset-2" href="https://data.gov.my/data-catalogue/lfs_qtr_state" target="_blank" rel="noopener noreferrer">data.gov.my</a>.
                Demand counts a sample of live listings, not every opening.
              </>
            ) : (
              "Figures are illustrative."
            )}
          </p>
        </Card>

      <BlurFade inView delay={0.25}>
        <Card>
          <CardHeader>
            <p className="text-xs font-medium tracking-wider text-muted-foreground uppercase">{scope}</p>
            <CardTitle className="text-lg">Evidence behind the numbers</CardTitle>
            <CardDescription>Follows the region and niche selected on the map{mode === "sample" ? ", and the quarter on its timeline" : ""}.</CardDescription>
          </CardHeader>
          <CardContent>
            {mode === "live" ? (
              <LiveEvidence
                key={`${selected}|${niche}`}
                data={data}
                events={publicEvents}
                place={place}
                nicheIndex={nicheIndex}
                postings={postingsFor(postings, selected, nicheIndex >= 0 ? niche : null, geometry)}
                demandOn={demandOn}
                supply={liveSupply}
                onEvent={showEvent}
              />
            ) : (
              <SampleEvidence data={data} events={publicEvents} place={place} rows={counts} previous={previous} period={period} nicheIndex={nicheIndex} onEvent={showEvent} />
            )}
          </CardContent>
        </Card>
      </BlurFade>

      <RegionList geometry={geometry} states={data.states} rows={mapRows} metric={metric} labels={labels} nicheIndex={nicheIndex} selected={selected} onSelect={setSelected} />

      <Directory data={data} events={publicEvents} onEvent={showEvent} onCommunity={showCommunity} />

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

// Full screen takes the whole map card (toolbar, map, key and panel), so every control stays available. Uses the
// Fullscreen API where available, otherwise (e.g. iPhone) a fixed overlay.
function useFullscreen(card: RefObject<HTMLDivElement | null>) {
  const [native, setNative] = useState(false)
  const [expanded, setExpanded] = useState(false)
  useEffect(() => {
    const sync = () => setNative(!!card.current && document.fullscreenElement === card.current)
    document.addEventListener("fullscreenchange", sync)
    return () => document.removeEventListener("fullscreenchange", sync)
  }, [card])
  useEffect(() => {
    document.documentElement.classList.toggle("explore-map-locked", expanded)
    if (!expanded) return
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setExpanded(false)
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("keydown", onKey)
      document.documentElement.classList.remove("explore-map-locked")
    }
  }, [expanded])
  function set(on: boolean) {
    const element = card.current
    if (!element) return
    if (on) {
      if (element.requestFullscreen) element.requestFullscreen().catch(() => setExpanded(true))
      else setExpanded(true)
    } else {
      setExpanded(false)
      if (document.fullscreenElement === element) document.exitFullscreen()
    }
  }
  return { on: native || expanded, expanded, set }
}

function MapKey({ niches, counts, metric, nicheIndex, unmeasured }: {
  niches: string[]
  counts: { demand: number; supply: number }[]
  metric: Metric
  nicheIndex: number
  unmeasured: Set<number>
}) {
  const chip = (label: string, color: number) => (
    <span key={label} className="inline-flex items-center gap-1.5"><Swatch color={color} />{label}</span>
  )
  return (
    <div className="explore-map-key flex flex-wrap gap-x-3.5 gap-y-1 px-4 text-xs text-muted-foreground">
      {!exploreStacked(nicheIndex, metric) ? (
        <>
          {exploreScales[metric].map(([label, color]) => chip(label, color))}
          {metric !== "demand" && nicheIndex >= 0 && unmeasured.has(nicheIndex) && <span>GitHub can't measure this niche, so the map shows no developers.</span>}
        </>
      ) : (
        <>
          {niches.map((name, index) => chip(unmeasured.has(index) && metric === "supply" ? `${name} (not measurable)` : name, exploreNicheColors[index]))}
          {metric === "gap" && <span>Muted colours = surplus. Stack size includes both shortages and surpluses.</span>}
          {metric !== "gap" && counts.every((row) => row[metric as "supply" | "demand"] === 0) && <span>Nothing counted for this region yet.</span>}
        </>
      )}
    </div>
  )
}

function Composition({ niches, counts, metric, labels, unmeasured }: {
  niches: string[]
  counts: { demand: number; supply: number }[]
  metric: Metric
  labels: Record<Metric, string>
  unmeasured: Set<number>
}) {
  const segments = exploreComposition(counts, metric)
  const heading = metric === "gap" ? "Gap by niche" : `${labels[metric]} by niche`
  return (
    <div className="grid content-start gap-2">
      <h4 className="text-sm font-semibold">{heading}</h4>
      <div aria-hidden="true" className="flex h-2.5 overflow-hidden rounded bg-border">
        {segments.map(({ value, color }, index) => (
          <span key={index} className="min-w-0" style={{ flex: Math.abs(value), background: exploreHex(color) }} />
        ))}
      </div>
      <ul className="text-xs">
        {segments.map(({ value, color }, index) => (
          <li key={niches[index]} className="flex justify-between gap-2 border-b py-1 last:border-0">
            <span className="inline-flex items-center gap-1.5"><Swatch color={color} />{niches[index]}</span>
            <strong className="tabular-nums">
              {metric === "supply" && unmeasured.has(index) ? <span className="font-normal text-muted-foreground">not measurable</span> : exploreFormat(value, metric)}
            </strong>
          </li>
        ))}
      </ul>
    </div>
  )
}

function FeedStatus({ label, text, busy, onRefresh }: { label: string; text: string; busy: boolean; onRefresh?: () => void }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span><span className="font-medium text-foreground">{label}</span> {text}</span>
      {onRefresh && (
        <Button variant="outline" size="icon-xs" aria-label={`Refresh ${label.toLowerCase()}`} title={`Refresh ${label.toLowerCase()}`} disabled={busy} onClick={onRefresh}>
          <RefreshCw className={cn(busy && "animate-spin")} />
        </Button>
      )}
    </span>
  )
}

const Fact = ({ label, value }: { label: string; value: string }) => (
  <div className="flex justify-between gap-2 border-b py-1 last:border-0">
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="font-semibold tabular-nums">{value}</dd>
  </div>
)

// The same figures as the map, as a searchable list. Stays usable when the map can't load (no WebGL falls back to
// 2D; a failed load points here).
function RegionList({ geometry, states, rows, metric, labels, nicheIndex, selected, onSelect }: {
  geometry: ExploreGeometry | null
  states: string[]
  rows: Map<string, { demand: number; supply: number }[]>
  metric: Metric
  labels: Record<Metric, string>
  nicheIndex: number
  selected: string
  onSelect: (id: string) => void
}) {
  const [query, setQuery] = useState("")
  const value = (id: string) => {
    const counts = rows.get(id)
    if (!counts) return 0
    return exploreStacked(nicheIndex, metric)
      ? counts.reduce((sum, row) => sum + exploreMetricValue(row, metric), 0)
      : exploreMetricValue(exploreRow(counts, nicheIndex), metric)
  }
  const needle = query.trim().toLowerCase()
  const regions = [
    ...states.map((state) => ({ id: state, name: state, parent: "" })),
    ...(needle && geometry ? [...geometry.districts.values()].map((d) => ({ id: d.id, name: d.name, parent: d.state })) : []),
  ]
    .filter((region) => !needle || region.name.toLowerCase().includes(needle))
    .map((region) => ({ ...region, value: value(region.id) }))
    .sort((a, b) => b.value - a.value)
  const max = Math.max(1, ...regions.map((r) => Math.abs(r.value)))
  const format = (n: number) => exploreFormat(n, metric)

  return (
    <BlurFade inView delay={0.25}>
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Browse as a list</CardTitle>
          <CardDescription>
            {labels[metric]} per state, ranked. Search to find a district. Selecting a region updates the map and the evidence above.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          <div className="relative max-w-sm">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search states and districts" aria-label="Search regions" className="pl-8" />
          </div>
          {regions.length ? (
            <ul className="grid max-h-96 gap-1 overflow-y-auto sm:grid-cols-2">
              {regions.map((region) => (
                <li key={region.id}>
                  <button
                    type="button"
                    aria-pressed={selected === region.id}
                    onClick={() => onSelect(selected === region.id ? "all" : region.id)}
                    className={cn(
                      "grid w-full grid-cols-[minmax(0,1fr)_80px_64px] items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-muted",
                      selected === region.id && "bg-cyan-50 ring-1 ring-cyan-500 dark:bg-[#388bfd1a] dark:ring-[#58a6ff]",
                    )}
                  >
                    <span className="truncate">
                      {region.name}
                      {region.parent && <span className="text-xs text-muted-foreground"> · {region.parent}</span>}
                    </span>
                    <span className="h-1.5 overflow-hidden rounded-full bg-muted">
                      <span
                        className={cn("block h-full rounded-full", metric === "gap" && region.value < 0 ? "bg-blue-500" : metric === "gap" ? "bg-rose-500" : metric === "demand" ? "bg-amber-500" : "bg-teal-500")}
                        style={{ width: `${(Math.abs(region.value) / max) * 100}%` }}
                      />
                    </span>
                    <span className="text-right font-medium tabular-nums">{format(region.value)}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No region matches “{query}”.</p>
          )}
        </CardContent>
      </Card>
    </BlurFade>
  )
}

// Community directory: events and communities, with their own filters (they don't change the map).
function Directory({ data, events, onEvent, onCommunity }: {
  data: StaticData
  events: EventItem[]
  onEvent: (event: EventItem) => void
  onCommunity: (community: Community) => void
}) {
  const [state, setState] = useState("all")
  const [niche, setNiche] = useState("all")
  const fits = (item: string, location: string) =>
    (niche === "all" || item === niche) && (state === "all" || location === state || location === "Online")
  const upcoming = events.filter((e) => fits(e.niche, e.state))
  const communities = data.communities.filter((c) => fits(c.niche, c.location))

  return (
    <section aria-labelledby="directory-title" className="mt-6 grid gap-4 border-t-2 pt-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="grid gap-1">
          <p className="text-xs font-medium tracking-wider text-muted-foreground uppercase">Community directory</p>
          <h2 id="directory-title" className="text-2xl font-semibold tracking-tight">Get involved</h2>
          <p className="max-w-xl text-sm text-muted-foreground">
            Upcoming events and communities you can join. This directory has its own filters and doesn't change the map.
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <FilterSelect id="directory-state" label="State" value={state} onChange={setState} all="All states" options={data.states} />
          <FilterSelect id="directory-niche" label="Niche" value={niche} onChange={setNiche} all="All niches" options={data.niches.map((n) => n.name)} />
        </div>
      </div>
      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><CalendarDays className="size-4" /> Upcoming events <Count n={upcoming.length} /></CardTitle>
          </CardHeader>
          <CardContent>
            <List empty="No matching events. Try another state or niche.">
              {upcoming.map((event) => (
                <Row key={event.id} title={event.title} meta={`${dateLabel(event.date)} · ${event.state} · ${event.type}`} chips={[event.niche, event.price || "Free"]} onOpen={() => onEvent(event)} action="Details" />
              ))}
            </List>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Users className="size-4" /> Communities <Count n={communities.length} /></CardTitle>
          </CardHeader>
          <CardContent>
            <List empty="No matching communities. Try another state or niche.">
              {communities.map((community) => (
                <Row key={community.title} title={community.title} meta={`${community.platform} · ${community.location}`} chips={[community.niche]} onOpen={() => onCommunity(community)} action="About" />
              ))}
            </List>
          </CardContent>
        </Card>
      </div>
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

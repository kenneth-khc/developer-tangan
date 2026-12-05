// Data behind the Explore map, in two modes that follow the Live API toggle:
// - sample: illustrative supply/demand with a quarterly history (ported from the old prototype's app.js, same numbers);
// - live: demand counted from GET /api/market postings, and supply from GET /api/supply: GitHub developer profiles per
//   state and niche, with OpenDOSM workforce shares used to estimate districts.
// The scene keeps references to `rows` and `history`, so both are updated in place, never replaced.
import type { MarketPosting, Niche, SupplyStatus, Workforce } from "@/lib/api"
import { exploreHash, type Counts, type Rows } from "@/lib/explore-map/helpers"
import type { ExploreGeometry, ExploreRegion } from "@/lib/explore-map/scene"

export interface MapData {
  rows: Rows
  history: Rows[]
}

// ---- Sample data ------------------------------------------------------------------------------------------------

// Illustrative quarterly history ending at today's figures (data.niches). Each niche grows at its own quarterly rate
// (demand and supply separately), with a small seeded drift per state and district.
export const explorePeriods = Array.from({ length: 12 }, (_, index) => {
  const quarter = 2024 * 4 + index // 2024 Q1 … 2026 Q4
  return `${Math.floor(quarter / 4)} Q${(quarter % 4) + 1}`
})
export const LATEST_PERIOD = explorePeriods.length - 1

const exploreGrowth: Record<string, [number, number]> = { // per quarter: [demand, supply]
  "AI / Machine learning": [0.085, 0.06], "Web development": [0.015, 0.025], "Cybersecurity": [0.05, 0.03],
  "Cloud / DevOps": [0.045, 0.035], "Data engineering": [0.05, 0.03], "Game development": [-0.02, 0.01],
}

function exploreCounts(state: string, item: Niche, period: number, states: string[]): Counts {
  const factor = state === "all" ? 1 : [0.32, 0.25, 0.12, 0.08][states.indexOf(state)] || 0.02
  const back = period - LATEST_PERIOD // 0 now, negative in the past
  const [demandGrowth, supplyGrowth] = exploreGrowth[item.name] || [0.03, 0.03]
  const drift = (seed: string) => (state === "all" ? 1 : 1 + (exploreHash(state + item.name + seed) - 0.5) * 0.05 * back)
  return {
    demand: Math.max(0, Math.round(item.demand * factor * (1 + demandGrowth) ** back * drift("d"))),
    supply: Math.max(0, Math.round(item.supply * factor * (state === "Penang" ? 1.15 : 1) * (1 + supplyGrowth) ** back * drift("s"))),
  }
}

export function sampleHistory(niches: Niche[], states: string[]): Rows[] {
  return explorePeriods.map((_, period) =>
    new Map(["all", ...states].map((state) => [state, niches.map((item) => exploreCounts(state, item, period, states))])),
  )
}

// Illustrative district split (as in map-demo): each district gets a seeded weight per niche and measure (drifting a
// little over time), and counts are shared out by largest remainder so districts still sum to their state.
export function allocateSampleDistricts(history: Rows[], geometry: ExploreGeometry) {
  const split = (count: number, districts: ExploreRegion[], seed: string, back: number) => {
    const weights = districts.map(({ id }) =>
      (0.5 + 0.9 * exploreHash(id + seed)) * Math.max(0.2, 1 + (exploreHash(id + seed + "g") - 0.5) * 0.06 * back))
    const sum = weights.reduce((total, weight) => total + weight, 0)
    const exact = weights.map((weight) => (count * weight) / sum)
    const shares = exact.map(Math.floor)
    let left = count - shares.reduce((total, share) => total + share, 0)
    for (const index of exact.map((_, index) => index).sort((a, b) => exact[b] - shares[b] - (exact[a] - shares[a]))) {
      if (left-- <= 0) break
      shares[index]++
    }
    return shares
  }
  history.forEach((rows, period) => {
    const back = period - LATEST_PERIOD
    for (const [state, districts] of geometry.children) {
      const counts = rows.get(state)!.map(({ supply, demand }, niche) => ({
        supply: split(supply, districts, `${niche}s`, back),
        demand: split(demand, districts, `${niche}d`, back),
      }))
      districts.forEach(({ id }, index) => rows.set(id, counts.map(({ supply, demand }) => ({ supply: supply[index], demand: demand[index] }))))
    }
  })
}

const exploreJobTitles: Record<string, string[]> = {
  "AI / Machine learning": ["Machine Learning Engineer", "Data Scientist", "AI Engineer (LLM apps)", "MLOps Engineer", "Computer Vision Engineer"],
  "Web development": ["Frontend Developer", "Full-stack Developer", "React Developer", "Backend Developer (Node.js)", "Web Developer"],
  "Cybersecurity": ["SOC Analyst", "Security Engineer", "Penetration Tester", "GRC Analyst", "Incident Responder"],
  "Cloud / DevOps": ["DevOps Engineer", "Cloud Engineer (AWS)", "Site Reliability Engineer", "Platform Engineer", "Kubernetes Administrator"],
  "Data engineering": ["Data Engineer", "Analytics Engineer", "ETL Developer", "BI Developer", "Data Platform Engineer"],
  "Game development": ["Unity Developer", "Game Programmer", "Technical Artist", "Gameplay Engineer", "Game QA Tester"],
}
const exploreJobSalary: Record<string, [number, number]> = {
  "AI / Machine learning": [5000, 11000], "Web development": [3500, 8000], "Cybersecurity": [4500, 10000],
  "Cloud / DevOps": [5000, 10500], "Data engineering": [4800, 9500], "Game development": [3200, 7000],
}
const exploreJobCompanies = ["Rimba Analytics", "Kita Labs", "Tanjung Digital", "Awan Cloudworks", "Pelita Systems", "Seri Data", "Lestari Tech", "Bayu Interactive", "Nusa Security", "Hijau Software", "Merak Studios", "Teras Fintech"]

export interface SamplePosting {
  title: string
  company: string
  place: string
  niche: string
  mode: string
  salary: string
  posted: string
}

/** Illustrative postings sized to the region's openings (seeded, so the same selection shows the same ones). */
export function samplePostings(regionId: string, place: string, rows: Counts[], nicheIndex: number, count: number, period: number, niches: string[]): SamplePosting[] {
  const total = rows.reduce((sum, { demand }) => sum + demand, 0)
  return Array.from({ length: count }, (_, index) => {
    const seed = `${regionId}|${period}|${nicheIndex}|${index}`
    let niche = nicheIndex
    if (niche < 0) { // pick niches in proportion to their openings
      let roll = exploreHash(seed + "n") * total
      niche = rows.findIndex(({ demand }) => (roll -= demand) < 0)
      if (niche < 0) niche = 0
    }
    const name = niches[niche]
    const titles = exploreJobTitles[name] || ["Software Engineer"]
    const [low, high] = exploreJobSalary[name] || [3500, 8000]
    const from = Math.round((low + (high - low) * 0.6 * exploreHash(seed + "s")) / 100) * 100
    const days = 1 + Math.floor(exploreHash(seed + "d") * 20)
    return {
      title: titles[Math.floor(exploreHash(seed + "t") * titles.length)],
      company: exploreJobCompanies[Math.floor(exploreHash(seed + "c") * exploreJobCompanies.length)],
      place,
      niche: name,
      mode: ["On-site", "Hybrid", "Remote"][Math.floor(exploreHash(seed + "m") * 3)],
      salary: `RM ${from.toLocaleString()}–${(Math.round((from * 1.45) / 100) * 100).toLocaleString()} / month`,
      posted: period === LATEST_PERIOD ? `${days}d ago` : explorePeriods[period],
    }
  })
}

// ---- Live data (GET /api/market) --------------------------------------------------------------------------------

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const districtPatterns = new WeakMap<ExploreRegion, RegExp>()
const districtPattern = (district: ExploreRegion) => {
  let pattern = districtPatterns.get(district)
  if (!pattern) districtPatterns.set(district, (pattern = new RegExp(`\\b${escapeRegExp(district.name)}\\b`, "i")))
  return pattern
}

/** The district a posting names in its location text, if any (otherwise it counts at state level only). */
export function postingDistrict(posting: MarketPosting, geometry: ExploreGeometry | null): ExploreRegion | undefined {
  if (!geometry || !posting.state) return undefined
  return geometry.children.get(posting.state)?.find((district) => districtPattern(district).test(posting.location || ""))
}

/** Postings counted for a region ("all", a state, or a district id) and niche (-1 = all), matching liveRows(). */
export function postingsFor(postings: MarketPosting[], regionId: string, nicheName: string | null, geometry: ExploreGeometry | null) {
  const district = geometry?.districts.get(regionId)
  return postings.filter((posting) => {
    if (!posting.niche || (nicheName && posting.niche !== nicheName)) return false
    if (regionId === "all") return true
    if (district) return posting.state === district.state && postingDistrict(posting, geometry) === district
    return posting.state === regionId
  })
}

const districtKey = (name: string) =>
  name.toLowerCase().normalize("NFD").replace(/&/g, " dan ").replace(/tanjong/g, "tanjung").replace(/[^a-z]/g, "")

/** OpenDOSM employed workforce per map district (latest year). States drawn as one district (KL, Perlis) use the state
 * figure. Districts whose names don't match OpenDOSM's are left out. */
export function districtWorkforce(geometry: ExploreGeometry | null, workforce: Workforce | null): Map<string, number> {
  const result = new Map<string, number>()
  if (!geometry || !workforce) return result
  const byName = new Map(workforce.districts.map((d) => [`${d.state}|${districtKey(d.district)}`, d.employed]))
  for (const [state, districts] of geometry.children) {
    if (districts.length === 1) {
      const employed = workforce.states[state]?.at(-1)
      if (employed) result.set(districts[0].id, employed)
      continue
    }
    for (const district of districts) {
      const employed = byName.get(`${state}|${districtKey(district.name)}`)
      if (employed) result.set(district.id, employed)
    }
  }
  return result
}

/** Live figures per region and niche. Demand: postings ("all" includes those that only say "Malaysia" or are remote).
 * Supply: GitHub developers per state; a district gets its state's count × its share of the state's workforce. */
export function liveRows(
  postings: MarketPosting[],
  supply: SupplyStatus | null,
  niches: string[],
  states: string[],
  geometry: ExploreGeometry | null,
): Rows {
  const empty = () => niches.map(() => ({ demand: 0, supply: 0 }))
  const rows: Rows = new Map([["all", empty()], ...states.map((state): [string, Counts[]] => [state, empty()])])
  for (const id of geometry?.districts.keys() ?? []) rows.set(id, empty())
  for (const posting of postings) {
    const index = posting.niche ? niches.indexOf(posting.niche) : -1
    if (index < 0) continue
    rows.get("all")![index].demand++
    if (!posting.state) continue
    if (!rows.has(posting.state)) rows.set(posting.state, empty())
    rows.get(posting.state)![index].demand++
    const district = postingDistrict(posting, geometry)
    if (district) rows.get(district.id)![index].demand++
  }

  const github = supply?.github
  if (github) {
    const workforce = districtWorkforce(geometry, supply?.workforce ?? null)
    for (const [state, counts] of Object.entries(github.states)) {
      if (!rows.has(state)) rows.set(state, empty())
      const districts = geometry?.children.get(state) ?? []
      const stateWorkforce = districts.reduce((sum, d) => sum + (workforce.get(d.id) || 0), 0)
      niches.forEach((name, index) => {
        const developers = counts.niches[name] ?? 0
        rows.get(state)![index].supply = developers
        rows.get("all")![index].supply += developers
        for (const district of districts) {
          const share = stateWorkforce ? (workforce.get(district.id) || 0) / stateWorkforce : 0
          rows.get(district.id)![index].supply = Math.round(developers * share)
        }
      })
    }
  }
  return rows
}

/** Live gap in comparable units: a region's share of Malaysia's postings minus its share of Malaysia's GitHub developers,
 * in percentage points (one decimal). For one niche, shares of that niche's national totals. For all niches (niche = -1),
 * shares of the all-niche totals, so the niches' pieces add up to the region's overall gap. Unmeasured niches stay 0. */
export function shareRows(rows: Rows, unmeasured: Set<number>, niche: number): Rows {
  const national = rows.get("all")!
  const measured = national.filter((_, index) => !unmeasured.has(index))
  const totals = (index: number) =>
    niche >= 0
      ? national[index]
      : { demand: measured.reduce((sum, row) => sum + row.demand, 0), supply: measured.reduce((sum, row) => sum + row.supply, 0) }
  const share = (value: number, total: number) => (total > 0 ? Math.round((value / total) * 1000) / 10 : 0)
  return new Map(
    [...rows].map(([id, counts]): [string, Counts[]] => [
      id,
      counts.map((row, index) =>
        unmeasured.has(index)
          ? { demand: 0, supply: 0 }
          : { demand: share(row.demand, totals(index).demand), supply: share(row.supply, totals(index).supply) },
      ),
    ]),
  )
}

/** Developers across all languages (not just the niche ones) for a region, matching how districts are estimated. */
export function totalDevelopers(supply: SupplyStatus | null, geometry: ExploreGeometry | null, regionId: string): number | null {
  const github = supply?.github
  if (!github) return null
  if (regionId === "all") return Object.values(github.states).reduce((sum, s) => sum + s.total, 0)
  const district = geometry?.districts.get(regionId)
  const state = github.states[district?.state ?? regionId]
  if (!state) return null
  if (!district) return state.total
  const workforce = districtWorkforce(geometry, supply!.workforce)
  const stateWorkforce = (geometry!.children.get(district.state) ?? []).reduce((sum, d) => sum + (workforce.get(d.id) || 0), 0)
  return stateWorkforce ? Math.round((state.total * (workforce.get(district.id) || 0)) / stateWorkforce) : null
}

/** Replace the map's figures in place (the scene holds references to both). */
export function applyRows(target: MapData, rows: Rows, history: Rows[]) {
  target.rows.clear()
  for (const [id, counts] of rows) target.rows.set(id, counts)
  target.history.splice(0, target.history.length, ...history)
}

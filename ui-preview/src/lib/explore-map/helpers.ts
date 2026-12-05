// Shared colour/format helpers for the Explore map. In frontend/ these were globals in app.js that explore-map.js read;
// here scene.js imports them, and the React views use the same ones so the key, tooltip and panel always agree.

/** gap = demand − supply (sample figures); ratio = openings per 1,000 developers (live: postings ÷ GitHub developers). */
export type Metric = "supply" | "demand" | "gap" | "ratio"
export type Counts = { demand: number; supply: number }
/** Region id ("all", a state name, or a district id like "JHR-0") → counts per niche, in data.niches order. */
export type Rows = Map<string, Counts[]>

export const SAMPLE_LABELS: Record<Metric, string> = { supply: "Profiles", demand: "Openings", gap: "Demand − supply", ratio: "Openings per 1k devs" }
export const LIVE_LABELS: Record<Metric, string> = { supply: "GitHub developers", demand: "Live postings", gap: "Demand − supply", ratio: "Postings per 1k devs" }

/** Niche names (data.niches order) and metric names for the scene's tooltip and HUD. Set by the map host. */
export const exploreConfig: { niches: string[]; labels: Record<Metric, string>; unmeasured: Set<number> } = {
  niches: [],
  labels: SAMPLE_LABELS,
  /** Niches with no developer measure (live: Cybersecurity). Left out of all-niche ratios so their openings don't
   * count against developers that were never counted. */
  unmeasured: new Set(),
}

export const exploreNicheColors = [0x8b5cf6, 0x22d3ee, 0x3b82f6, 0xf59e0b, 0x10b981, 0xec4899]
export const exploreScales: Record<Metric, [string, number][]> = {
  supply: [["Fewer profiles", 0x163b39], ["More profiles", 0x2dd4bf]],
  demand: [["Fewer openings", 0x3f2f10], ["More openings", 0xf5a524]],
  gap: [["Surplus", 0x4f8dff], ["Balanced", 0x3a4e52], ["Shortage", 0xff5a4d]],
  ratio: [["Fewer openings per developer", 0x2b2140], ["More openings per developer", 0xc084fc]],
}

export function mixExploreColor(from: number, to: number, ratio: number): number {
  return [16, 8, 0].reduce(
    (color, shift) => color | (Math.round(((from >> shift) & 255) * (1 - ratio) + ((to >> shift) & 255) * ratio) << shift),
    0,
  )
}

export const exploreHex = (color: number) => `#${color.toString(16).padStart(6, "0")}`
export const exploreSigned = (value: number) => `${value > 0 ? "+" : ""}${value.toLocaleString()}`
export function exploreMetricValue(row: Counts, metric: Metric): number {
  if (metric === "gap") return row.demand - row.supply
  if (metric === "ratio") return row.supply > 0 ? Math.round((row.demand / row.supply) * 10000) / 10 : 0
  return row[metric]
}
export const exploreFormat = (value: number, metric: Metric) => (metric === "gap" ? exploreSigned(value) : value.toLocaleString())

/** A ratio doesn't add up across niches, so with "all niches" it's drawn from the totals instead of a stack. */
export const exploreStacked = (niche: number, metric: Metric) => niche < 0 && metric !== "ratio"
/** One niche's counts, or the measured niches added up (niche = -1; only ratios are drawn from totals). */
export const exploreRow = (counts: Counts[], niche: number): Counts =>
  niche >= 0
    ? counts[niche]
    : counts.reduce(
        (sum, row, index) => (exploreConfig.unmeasured.has(index) ? sum : { demand: sum.demand + row.demand, supply: sum.supply + row.supply }),
        { demand: 0, supply: 0 },
      )

export function exploreComposition(rows: Counts[], metric: Metric) {
  return rows.map((row, index) => {
    const value = exploreMetricValue(row, metric)
    const color = exploreNicheColors[index % exploreNicheColors.length]
    return { value, color: value < 0 ? mixExploreColor(color, 0x3a4e52, 0.6) : color }
  })
}

export function exploreHash(text: string): number {
  let hash = 1779033703 ^ text.length
  for (let index = 0; index < text.length; index++) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 3432918353)
    hash = (hash << 13) | (hash >>> 19)
  }
  return ((hash ^ (hash >>> 16)) >>> 0) / 4294967296
}

export const escapeHTML = (value: unknown) =>
  String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!)

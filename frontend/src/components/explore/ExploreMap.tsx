// React host for the Explore map scene (src/lib/explore-map/scene.js, ported from the old prototype's explore-map.js).
// The scene draws into its own element (React never renders into it) and keeps references to `rows` and `history`,
// which this component updates in place before every scene.update().
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"

import { exploreConfig, type Metric, type Rows } from "@/lib/explore-map/helpers"
import { createExploreMap, type ExploreGeometry, type ExploreScene } from "@/lib/explore-map/scene"
import { applyRows, type MapData } from "@/lib/explore-data"

interface Props {
  geometry: ExploreGeometry | null
  /** Set when the geometry couldn't load: the status overlay then points to the list instead. */
  failed: boolean
  /** Niche names, in the order of each region's counts. */
  niches: string[]
  /** Metric names for the tooltip and HUD (sample and live data name them differently). */
  labels: Record<Metric, string>
  /** Niche indices with no supply measure, left out of all-niche totals. */
  unmeasured: Set<number>
  rows: Rows
  history: Rows[]
  selected: string
  metric: Metric
  nicheIndex: number
  onSelect: (id: string) => void
  onScene: (scene: ExploreScene | null) => void
  /** Overlays drawn above the map (full-screen button, timeline). */
  children?: ReactNode
}

export function ExploreMap({ geometry, failed, niches, labels, unmeasured, rows, history, selected, metric, nicheIndex, onSelect, onScene, children }: Props) {
  const stageRef = useRef<HTMLDivElement>(null)
  const [data] = useState<MapData>(() => ({ rows: new Map(), history: [] }))
  const [scene, setScene] = useState<ExploreScene | null>(null)
  const [error, setError] = useState(false)
  const select = useRef(onSelect)
  const report = useRef(onScene)
  useLayoutEffect(() => {
    select.current = onSelect
    report.current = onScene
  })

  // The scene is created once the geometry has loaded. Each run gets its own container, so a run that's cancelled
  // while three.js is still loading (React StrictMode mounts twice) never touches the live one.
  useEffect(() => {
    const stage = stageRef.current
    if (!geometry || !stage) return
    let cancelled = false
    let created: ExploreScene | null = null
    const root = document.createElement("div")
    const hover = document.createElement("span")
    hover.className = "explore-map-hover hidden"
    hover.setAttribute("aria-hidden", "true")
    root.append(hover)
    stage.append(root)
    createExploreMap(root, hover, geometry, data.rows, data.history, (id) => select.current(id), () => {})
      .then((made) => {
        if (cancelled) return made.destroy()
        created = made
        setScene(made)
        report.current(made)
      })
      .catch((reason) => {
        if (cancelled) return
        console.warn("Explore map startup failed", reason)
        setError(true)
      })
    return () => {
      cancelled = true
      created?.destroy()
      root.remove()
      setScene(null)
      report.current(null)
    }
    // `data` already holds the current figures: the layout effect below runs before this one.
  }, [geometry, data])

  useLayoutEffect(() => {
    Object.assign(exploreConfig, { niches, labels, unmeasured }) // read by the scene's tooltip and HUD
    applyRows(data, rows, history)
    scene?.update(selected, metric, nicheIndex)
  }, [scene, data, niches, labels, unmeasured, rows, history, selected, metric, nicheIndex])

  const status = failed || error ? "The map couldn't load. Use “Find a state or district” above to explore the same figures." : !scene ? "Loading the map…" : ""
  return (
    <div className="explore-map-viewport relative h-[clamp(300px,42vw,470px)] overflow-hidden rounded-xl bg-[#0b1618]">
      <div ref={stageRef} className="explore-map-stage" />
      {status && (
        <p role="status" className="pointer-events-none absolute inset-0 grid place-items-center p-7 text-center text-sm text-slate-200">
          {status}
        </p>
      )}
      {children}
    </div>
  )
}

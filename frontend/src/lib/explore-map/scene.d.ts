import type { Metric, Rows } from "./helpers"

export interface ExploreRegion {
  id: string
  name: string
  /** The state a district belongs to (a state's own name for states). */
  state: string
  path: string
  cx: number
  cy: number
}
export interface ExploreGeometry {
  width: number
  height: number
  states: Map<string, ExploreRegion>
  districts: Map<string, ExploreRegion>
  children: Map<string, ExploreRegion[]>
}
export interface ExploreScene {
  kind: "3d" | "2d"
  update(selected: string, metric: Metric, niche: number): void
  zoom(direction: 1 | -1): void
  reset(): void
  destroy(): void
}

export function prepareExploreGeometry(data: unknown): ExploreGeometry
export function createExploreMap(
  viewport: HTMLElement,
  hover: HTMLElement,
  geometry: ExploreGeometry,
  rows: Rows,
  history: Rows[],
  onSelect: (id: string) => void,
  onLevel: (districts: boolean) => void,
): Promise<ExploreScene>

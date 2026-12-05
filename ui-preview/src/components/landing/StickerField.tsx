import { useLayoutEffect, useRef, useState } from "react"
import { cn } from "@/lib/utils"
import { STICKERS, TILE } from "./stickers"

type Box = { x: number; y: number; w: number; h: number }
type Placed = Box & { src: string; key: string }

/** One repeat of the pattern on screen, in css px (default). */
const TILE_PX = 998
/** Stickers closer than this to the avoided element are pushed away until they're this far from it. */
const MARGIN = 24
/** Minimum gap kept between a nudged sticker and its neighbours. */
const GAP = 8

/** A stable 0–1 number per sticker, so each one keeps its own rhythm across renders. */
const seeded = (key: string, salt: number) => {
  let h = 2166136261 ^ salt
  for (const c of key) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return ((h >>> 0) % 10000) / 10000
}

const overlaps = (a: Box, b: Box, pad = 0) =>
  a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad

/**
 * The landing pattern, rendered sticker by sticker in the same repeating layout as the original pattern. Stickers that come
 * within MARGIN of `avoid()` (the logo's artwork, in viewport coordinates) slide straight outward, just far enough;
 * every other sticker stays exactly where the pattern puts it.
 */
export function StickerField({
  avoid,
  tileWidth = TILE_PX,
  pulse = false,
  className,
}: {
  avoid?: () => DOMRect | null
  /** on-screen width of one repeat of the pattern, in css px */
  tileWidth?: number
  /** each sticker gently swells and fades on its own rhythms (off for people who prefer reduced motion) */
  pulse?: boolean
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const avoidRef = useRef(avoid)
  const [placed, setPlaced] = useState<Placed[]>([])

  useLayoutEffect(() => {
    avoidRef.current = avoid
  })

  useLayoutEffect(() => {
    const field = ref.current
    if (!field) return
    let frame = 0
    const layout = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => setPlaced(arrange(field, avoidRef.current?.() ?? null, tileWidth)))
    }
    layout()
    // the logo fades/slides in (BlurFade), so measure again once it has settled
    const settle = setTimeout(layout, 900)
    const observer = new ResizeObserver(layout)
    observer.observe(field)
    window.addEventListener("resize", layout)
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(settle)
      observer.disconnect()
      window.removeEventListener("resize", layout)
    }
  }, [tileWidth])

  return (
    <div ref={ref} aria-hidden className={cn("pointer-events-none overflow-hidden select-none", className)}>
      {placed.map((s) => (
        <img
          key={s.key}
          src={s.src}
          alt=""
          draggable={false}
          decoding="async"
          className={cn("absolute max-w-none", pulse && "motion-safe:animate-sticker-pulse")}
          style={{
            left: s.x,
            top: s.y,
            width: s.w,
            height: s.h,
            // swell: 3.5–6.5 s per breath; fade: 5–9 s. Both start partway through, so no two hands move together
            // and each hand's swell and fade keep drifting in and out of step
            ...(pulse && {
              animationDuration: `${3.5 + seeded(s.key, 1) * 3}s, ${5 + seeded(s.key, 3) * 4}s`,
              animationDelay: `${-seeded(s.key, 2) * 6.5}s, ${-seeded(s.key, 4) * 9}s`,
            }),
          }}
        />
      ))}
    </div>
  )
}

function arrange(field: HTMLElement, avoidRect: DOMRect | null, tileWidth: number): Placed[] {
  const bounds = field.getBoundingClientRect()
  const scale = tileWidth / TILE.width
  const tileW = TILE.width * scale
  const tileH = TILE.height * scale

  // every sticker of every tile that reaches into the field, as a repeating background would draw them
  const all: Placed[] = []
  for (let ty = 0; ty * tileH < bounds.height; ty++)
    for (let tx = 0; tx * tileW < bounds.width; tx++)
      STICKERS.forEach((s, i) => {
        const box = { x: tx * tileW + s.x * scale, y: ty * tileH + s.y * scale, w: s.w * scale, h: s.h * scale }
        if (box.x < bounds.width && box.y < bounds.height) all.push({ ...box, src: s.src, key: `${tx}-${ty}-${i}` })
      })
  if (!avoidRect || avoidRect.width === 0) return all

  const zone = {
    x: avoidRect.left - bounds.left - MARGIN,
    y: avoidRect.top - bounds.top - MARGIN,
    w: avoidRect.width + MARGIN * 2,
    h: avoidRect.height + MARGIN * 2,
  }
  const centre = { x: zone.x + zone.w / 2, y: zone.y + zone.h / 2 }
  // a nudged sticker may not stick out of the field any further than it already did (no sliding under the header)
  const inside = (b: Box, from: Box) =>
    b.x >= Math.min(0, from.x) &&
    b.y >= Math.min(0, from.y) &&
    b.x + b.w <= Math.max(bounds.width, from.x + from.w) &&
    b.y + b.h <= Math.max(bounds.height, from.y + from.h)
  const kept = all.filter((s) => !overlaps(s, zone))

  for (const s of all.filter((s) => overlaps(s, zone))) {
    // push along the line from the logo's centre through the sticker's centre; if a neighbour is in the way, tilt
    // the direction a little at a time
    const away = Math.atan2(s.y + s.h / 2 - centre.y, s.x + s.w / 2 - centre.x)
    let spot: Placed | null = null
    for (const tilt of [0, 0.25, -0.25, 0.5, -0.5, 0.8, -0.8]) {
      const angle = away + tilt
      for (let distance = 4; !spot && distance <= 400; distance += 4) {
        const candidate = { ...s, x: s.x + Math.cos(angle) * distance, y: s.y + Math.sin(angle) * distance }
        if (!overlaps(candidate, zone) && inside(candidate, s) && !kept.some((k) => overlaps(candidate, k, GAP))) spot = candidate
      }
      if (spot) break
    }
    if (spot) kept.push(spot) // nowhere to go (very narrow screens): leave it out rather than crowd the logo
  }
  return kept
}

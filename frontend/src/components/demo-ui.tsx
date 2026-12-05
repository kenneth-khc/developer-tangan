// Small pieces shared by the demo's views: platform logos, tier badges and rings, the sticker band at the top of a
// page, and the "show N more" clamp used by long lists.
import { useState, type ReactNode } from "react"
import { ArrowUpRight } from "lucide-react"

import type { Tier } from "@/lib/api"
import { TIER_LABELS, platformNamed } from "@/lib/demo"
import { cn } from "@/lib/utils"
import { StickerField } from "@/components/landing/StickerField"
import { STICKERS } from "@/components/landing/stickers"
import { Button } from "@/components/ui/button"

export const TIER_STYLES: Record<Tier, { badge: string; bar: string; text: string; ring: string; border: string; dot: string }> = {
  3: { badge: "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 ring-emerald-600/20 dark:ring-emerald-400/30", bar: "bg-emerald-500", text: "text-emerald-600 dark:text-emerald-400", ring: "#10b981", border: "border-l-emerald-500", dot: "bg-emerald-500" },
  2: { badge: "bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 ring-amber-600/20 dark:ring-amber-400/30", bar: "bg-amber-500", text: "text-amber-600 dark:text-amber-400", ring: "#f59e0b", border: "border-l-amber-500", dot: "bg-amber-500" },
  1: { badge: "bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 ring-rose-600/20 dark:ring-rose-400/30", bar: "bg-rose-500", text: "text-rose-600 dark:text-rose-400", ring: "#f43f5e", border: "border-l-rose-500", dot: "bg-rose-500" },
}

// Near-black logos (GitHub #181717, Devpost #003E54) disappear on a dark page: in dark mode they're drawn in white.
const DARK_LOGOS = new Set(["GitHub", "Devpost"])

export function PlatformLogo({ name, className }: { name: string; className?: string }) {
  const icon = platformNamed(name)?.icon
  if (icon)
    return (
      <img
        src={`/assets/platforms/${icon}`}
        alt=""
        width={18}
        height={18}
        loading="lazy"
        className={cn("size-[18px] shrink-0", DARK_LOGOS.has(name) && "dark:brightness-0 dark:invert", className)}
      />
    )
  return (
    <span className={cn("grid size-[18px] shrink-0 place-items-center rounded bg-muted text-[9px] font-semibold uppercase", className)} aria-hidden>
      {name.slice(0, 2)}
    </span>
  )
}

export function TierBadge({ tier, label, className }: { tier: Tier; label?: string; className?: string }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset", TIER_STYLES[tier].badge, className)}>
      {label ?? TIER_LABELS[tier].label}
    </span>
  )
}

export function TierRing({ tier }: { tier: Tier }) {
  const pct = (tier / 3) * 100
  return (
    <div
      role="img"
      aria-label={`Overall tier: ${TIER_LABELS[tier].label}`}
      className="grid size-28 shrink-0 place-items-center rounded-full"
      style={{ background: `conic-gradient(${TIER_STYLES[tier].ring} ${pct}%, var(--muted) 0)` }}
    >
      <div className="grid size-[92px] place-items-center rounded-full bg-background px-2 text-center">
        <span className={cn("text-xs leading-tight font-semibold", TIER_STYLES[tier].text)}>{TIER_LABELS[tier].label}</span>
      </div>
    </div>
  )
}

/** "<specific missing piece>: <what to build>" with a bold lead-in. */
export function NextStep({ step }: { step: string }) {
  const match = step.match(/^([^:]{3,60}):\s+(.+)$/)
  return (
    <li className="flex gap-2">
      <ArrowUpRight className="mt-0.5 size-4 shrink-0 text-cyan-600 dark:text-[#58a6ff]" />
      <span>{match ? <><strong className="font-semibold">{match[1]}:</strong> {match[2]}</> : step}</span>
    </li>
  )
}

export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn("text-[11px] font-semibold tracking-wider text-muted-foreground uppercase", className)}>{children}</p>
}

export function Chip({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("inline-flex items-center rounded-full border bg-muted/50 px-2 py-0.5 text-xs text-muted-foreground", className)}>{children}</span>
}

/** The landing page's sticker pattern as a band behind the top of a page: full window width, fading out below. */
const STICKER_LOOK = "pointer-events-none -z-10 opacity-[.36] dark:opacity-[.55] dark:saturate-[.65]"

/** The landing page's stickers in a band across the top of a page, faded out at the sides and towards the content. */
export function StickerBand({ tall = false }: { tall?: boolean }) {
  return (
    <StickerField
      tileWidth={798}
      pulse
      className={cn(
        STICKER_LOOK,
        "absolute top-0 left-1/2 w-screen -translate-x-1/2 [mask-image:linear-gradient(to_right,transparent,#000_12%,#000_88%,transparent),linear-gradient(to_bottom,#000_40%,transparent)] [mask-composite:intersect]",
        tall ? "h-[720px]" : "h-[420px]",
      )}
    />
  )
}

/** The stickers in the window's sides only, beside the content column (`column` px wide) and fading out before they
 *  reach it, as in the old prototype's Analyze. Fixed, so they stay put while the page scrolls; on windows narrower than the
 *  column there are no sides to fill. */
export function StickerSides({ column }: { column: number }) {
  const edge = column / 2
  const mask = `linear-gradient(to right, #000 calc(50% - ${edge + 100}px), transparent calc(50% - ${edge}px), transparent calc(50% + ${edge}px), #000 calc(50% + ${edge + 100}px))`
  return <StickerField tileWidth={798} pulse className={cn(STICKER_LOOK, "fixed inset-0")} style={{ maskImage: mask, WebkitMaskImage: mask }} />
}

/** The four stickers of the phone row: the pointing "look" hand, the heart hands, the "hi" hand and the green hand. */
const ROW_STICKERS = [0, 1, 8, 6]

/** A single row of stickers spaced evenly across the window, for the top of a hero on phones, where the pattern
 *  itself would be hidden behind the full-width title. Same look and breathing as the pattern. */
export function StickerRow({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn(STICKER_LOOK, "absolute left-1/2 flex w-screen -translate-x-1/2 items-center justify-evenly select-none", className)}>
      {ROW_STICKERS.map((index, n) => (
        <img
          key={index}
          src={STICKERS[index].src}
          alt=""
          draggable={false}
          className="h-12 w-auto max-w-[22vw] object-contain motion-safe:animate-sticker-pulse motion-safe:will-change-[transform,opacity]"
          style={{ animationDuration: `${4 + n * 0.7}s, ${6 + n * 0.9}s`, animationDelay: `${-n * 1.3}s, ${-n * 2.1}s` }}
        />
      ))}
    </div>
  )
}

/** Shows the first `limit` children; the rest behind "Show N more <noun>". */
export function Clamp({ items, limit, noun, className }: { items: ReactNode[]; limit: number; noun: string; className?: string }) {
  const [open, setOpen] = useState(false)
  const rest = items.length - limit
  return (
    <>
      <div className={className}>{open || rest <= 0 ? items : items.slice(0, limit)}</div>
      {rest > 0 && (
        <div className="flex justify-center pt-3">
          <Button type="button" variant="outline" size="sm" onClick={() => setOpen(!open)}>
            {open ? "Show less" : `Show ${rest} more ${rest === 1 ? noun.replace(/s$/, "") : noun}`}
          </Button>
        </div>
      )}
    </>
  )
}

export function Avatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("grid shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#5aa6c8] to-[#2f6f8f] font-semibold text-white", className)}
    >
      {name}
    </span>
  )
}

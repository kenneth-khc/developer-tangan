import { useRef, useSyncExternalStore } from "react"
import { ArrowRight } from "lucide-react"
import { StickerField } from "@/components/landing/StickerField"
import { StickerRow } from "@/components/demo-ui"
import { BlurFade } from "@/components/ui/blur-fade"
import { cn } from "@/lib/utils"
// Imported (not served from public/) so Vite gives each version its own URL and an edited logo is never stale.
import logoDark from "@/assets/brand/devtangan_dark.svg"
import logoLight from "@/assets/brand/devtangan_light.svg"
import logoWideDark from "@/assets/brand/devtangan_split_dark.svg"
import logoWideLight from "@/assets/brand/devtangan_split_light.svg"

/** Where the artwork sits inside the logo SVG (681 × 440.3): the rest of the image is empty space. */
const ARTWORK = { left: 200 / 681, top: 77 / 440.3, width: 433 / 681, height: 343 / 440.3 }
/** The same for the wide logo shown on phones (1440 × 810, artwork at x 21–1418, y 155–617). */
const ARTWORK_WIDE = { left: 21 / 1440, top: 155 / 810, width: 1397 / 1440, height: 462 / 810 }
/** From this width up the stacked logo sits beside the text; below it the wide logo sits above the headline. */
const SIDE_BY_SIDE = "(min-width: 768px)"
/** On phones the pattern is drawn smaller (one repeat this wide, in px), so more of it fits around the logo. */
const PHONE_TILE = 620

const subscribeWidth = (onChange: () => void) => {
  const query = matchMedia(SIDE_BY_SIDE)
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}
const isSideBySide = () => matchMedia(SIDE_BY_SIDE).matches

// Landing page, ported from the old prototype (#home): headline, two calls to action and the brandmark over the tiled pattern.
export function Home({ theme }: { theme: "light" | "dark" }) {
  const logo = useRef<HTMLImageElement>(null)
  const sideBySide = useSyncExternalStore(subscribeWidth, isSideBySide)
  // the logo's visible artwork, not its image box, so stickers are only nudged when they're near the drawing
  const artwork = () => {
    // until the logo has loaded its box has no height, and nudging around that would only move stickers twice
    const img = logo.current
    const box = img?.complete && img.naturalWidth ? img.getBoundingClientRect() : null
    const art = matchMedia(SIDE_BY_SIDE).matches ? ARTWORK : ARTWORK_WIDE
    return box
      ? new DOMRect(
          box.left + box.width * art.left,
          box.top + box.height * art.top,
          box.width * art.width,
          box.height * art.height,
        )
      : null
  }

  return (
    // fills the window below the top bar (95px tall on phones, where the tabs wrap onto a second row; 69px from
    // tablets up), so the pattern behind it reaches the bottom of the screen instead of stopping under the buttons
    <section className="relative isolate grid content-center items-center gap-1 pt-24 text-center sm:gap-3 md:text-left min-h-[calc(100svh-95px)] pb-10 sm:min-h-[calc(100svh-69px)] md:grid-cols-[0.9fr_1.1fr] md:pt-0">
      {/* the pattern spans the full window width, faded out at both edges; stickers next to the logo are nudged away
          from it, and each one breathes on its own rhythm. Same colours in both themes: dark mode only dims it (the old prototype inverted it, which turned the
          pastels brown) */}
      <StickerField
        avoid={artwork}
        tileWidth={sideBySide ? undefined : PHONE_TILE}
        pulse
        className="absolute inset-y-0 left-1/2 -z-10 w-screen max-md:top-24 -translate-x-1/2 opacity-[.36] [mask-image:linear-gradient(to_right,transparent,#000_12%,#000_88%,transparent)] dark:opacity-[.55] dark:saturate-[.65]"
      />
      {/* phones: an even row of stickers across the top band, above the logo (the pattern starts below it) */}
      <StickerRow className="top-6 md:hidden" />
      <div className="mx-auto max-w-[630px] py-5 md:mx-0 md:py-8">
        <div className="relative">
          {/* a patch of page colour behind the title and subtitle, so the pattern never sits under the text; a light
              blur softens its edge without smearing the stickers it covers */}
          <div aria-hidden className="absolute -inset-x-10 -inset-y-8 rounded-[48px] bg-background blur-lg" />
          <BlurFade delay={0.05}>
            <h1 className="mx-auto mb-6 max-w-[570px] font-heading text-[clamp(56px,13vw,84px)] leading-[.94] font-semibold tracking-[-.055em] whitespace-nowrap text-[#343434] md:text-[clamp(58px,7.4vw,88px)] dark:text-[#e6edf3]">
              Make your
              <br />
              skills go
              <br />
              further
            </h1>
          </BlurFade>
          <BlurFade delay={0.12}>
            <p className="mx-auto max-w-[565px] text-xs leading-[1.12] font-extrabold tracking-[.015em] text-[#373737] sm:text-sm dark:text-[#e6edf3]">
              See how your experience matches a tech role. Discover what to learn next and explore opportunities across Malaysia.
            </p>
          </BlurFade>
        </div>
        <BlurFade delay={0.2}>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-4 sm:gap-6 md:justify-start">
            <Pill href="#analyze">Check my fit</Pill>
            <Pill href="#explore">Explore the tech scene</Pill>
          </div>
        </BlurFade>
      </div>
      {/* on phones the wide logo opens the hero, centred above the headline (its empty bands above and below are
          trimmed with negative margins); from tablets up the stacked logo sits beside the text */}
      <BlurFade delay={0.15} className="order-first grid w-full min-w-0 items-center justify-items-center md:order-none md:-translate-y-[22px] md:justify-items-end">
        <div className="relative w-[min(84vw,380px)] max-w-[620px] max-md:-mt-[9%] max-md:-mb-[11%] md:w-full md:scale-[1.2]">
          {/* keeps the pattern away from the logo: an oval of page colour with a short fade at its edge, centred on the
              artwork (which sits at x 200–633, y 77–420 of the SVG's 681×440) */}
          <div
            aria-hidden
            className="absolute top-[48%] left-1/2 h-[62%] w-[106%] -translate-x-1/2 -translate-y-1/2 bg-[radial-gradient(closest-side,var(--background)_80%,transparent)] md:top-[56%] md:left-[61%] md:h-[112%] md:w-[86%]"
          />
          <picture>
            <source media={SIDE_BY_SIDE} srcSet={theme === "dark" ? logoDark : logoLight} />
            <img
              ref={logo}
              src={theme === "dark" ? logoWideDark : logoWideLight}
              alt="Developer Tangan"
              className="relative block h-auto w-full"
            />
          </picture>
        </div>
      </BlurFade>
    </section>
  )
}

function Pill({ href, children }: { href: string; children: string }) {
  return (
    <a
      href={href}
      className={cn(
        "inline-flex min-h-12 items-center justify-center gap-3 rounded-full border-[1.5px] border-[#454545] bg-background px-[18px] py-2.5 text-xs font-bold whitespace-nowrap text-[#252525] shadow-[0_5px_0_#171717] transition-[transform,box-shadow] duration-150",
        "hover:translate-y-0.5 hover:shadow-[0_3px_0_#171717] focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none sm:min-h-[52px] sm:px-6 sm:text-[13px]",
        "dark:border-[#d6d6d6] dark:bg-[#0d1117] dark:text-[#f0f0f0] dark:shadow-[0_5px_0_#000] dark:hover:shadow-[0_3px_0_#000]",
      )}
    >
      {children} <ArrowRight className="size-4" aria-hidden />
    </a>
  )
}

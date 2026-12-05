import { useRef } from "react"
import { ArrowRight } from "lucide-react"
import { StickerField } from "@/components/landing/StickerField"
import { BlurFade } from "@/components/ui/blur-fade"
import { cn } from "@/lib/utils"
// Imported (not served from public/) so Vite gives each version its own URL and an edited logo is never stale.
import logoDark from "@/assets/brand/devtangan_dark.svg"
import logoLight from "@/assets/brand/devtangan_light.svg"

/** Where the artwork sits inside the logo SVG (681 × 440.3): the rest of the image is empty space. */
const ARTWORK = { left: 200 / 681, top: 77 / 440.3, width: 433 / 681, height: 343 / 440.3 }

// Landing page, ported from frontend/ (#home): headline, two calls to action and the brandmark over the tiled pattern.
export function Home({ theme }: { theme: "light" | "dark" }) {
  const logo = useRef<HTMLImageElement>(null)
  // the logo's visible artwork, not its image box, so stickers are only nudged when they're near the drawing
  const artwork = () => {
    const box = logo.current?.getBoundingClientRect()
    return box
      ? new DOMRect(
          box.left + box.width * ARTWORK.left,
          box.top + box.height * ARTWORK.top,
          box.width * ARTWORK.width,
          box.height * ARTWORK.height,
        )
      : null
  }

  return (
    <section className="relative isolate grid items-center gap-1 pt-8 sm:gap-3 md:min-h-[min(720px,calc(100svh-4rem))] md:grid-cols-[0.9fr_1.1fr] md:pt-0">
      {/* the pattern spans the full window width, faded out at both edges; stickers next to the logo are nudged away
          from it, and each one breathes on its own rhythm. Same colours in both themes: dark mode only dims it (frontend/ inverted it, which turned the
          pastels brown) */}
      <StickerField
        avoid={artwork}
        pulse
        className="absolute inset-y-0 left-1/2 -z-10 w-screen -translate-x-1/2 opacity-[.36] [mask-image:linear-gradient(to_right,transparent,#000_12%,#000_88%,transparent)] dark:opacity-[.55] dark:saturate-[.65]"
      />
      <div className="max-w-[630px] py-5 md:py-8">
        <div className="relative">
          {/* a patch of page colour behind the title and subtitle, so the pattern never sits under the text; a light
              blur softens its edge without smearing the stickers it covers */}
          <div aria-hidden className="absolute -inset-x-10 -inset-y-8 rounded-[48px] bg-background blur-lg" />
          <BlurFade delay={0.05}>
            <h1 className="mb-6 max-w-[570px] font-['Helvetica_Neue',Helvetica,Arial,sans-serif] text-[clamp(56px,13vw,84px)] leading-[.94] font-light tracking-[-.055em] whitespace-nowrap text-[#343434] md:text-[clamp(58px,7.4vw,88px)] dark:text-[#e6edf3]">
              Make your
              <br />
              skills go
              <br />
              further
            </h1>
          </BlurFade>
          <BlurFade delay={0.12}>
            <p className="max-w-[565px] text-xs leading-[1.12] font-extrabold tracking-[.015em] text-[#373737] sm:text-sm dark:text-[#e6edf3]">
              See how your experience matches a tech role. Discover what to learn next and explore opportunities across Malaysia.
            </p>
          </BlurFade>
        </div>
        <BlurFade delay={0.2}>
          <div className="mt-6 flex flex-wrap items-center gap-4 sm:gap-6">
            <Pill href="#analyze">Check my fit</Pill>
            <Pill href="#explore">Explore the tech scene</Pill>
          </div>
        </BlurFade>
      </div>
      <BlurFade delay={0.15} className="grid w-full min-w-0 items-center justify-items-end md:-translate-y-[22px]">
        <div className="relative w-[min(58vw,290px)] max-w-[620px] scale-[1.2] md:w-full">
          {/* keeps the pattern away from the logo: an oval of page colour with a short fade at its edge, centred on the
              artwork (which sits at x 200–633, y 77–420 of the SVG's 681×440) */}
          <div
            aria-hidden
            className="absolute top-[56%] left-[61%] h-[112%] w-[86%] -translate-x-1/2 -translate-y-1/2 bg-[radial-gradient(closest-side,var(--background)_80%,transparent)]"
          />
          <img
            ref={logo}
            src={theme === "dark" ? logoDark : logoLight}
            alt="Developer Tangan"
            className="relative block h-auto w-full"
          />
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

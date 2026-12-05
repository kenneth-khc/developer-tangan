// The landing pattern as individual stickers, extracted from the original pattern.svg (no longer in the repo) so the ones next to the
// logo can be nudged away. Positions are in the pattern tile's units (1440 × 810), top-left corner.
const urls = import.meta.glob<string>("@/assets/brand/stickers/*.webp", { eager: true, query: "?url", import: "default" })
const byName = Object.fromEntries(Object.entries(urls).map(([path, url]) => [path.split("/").pop(), url]))

export const TILE = { width: 1440, height: 810 }

const LAYOUT = [
  { file: "sticker-1.webp", x: 65.8, y: 60.8, w: 215.8, h: 114.2 },
  { file: "sticker-2.webp", x: 291.7, y: 200.8, w: 225, h: 113.3 },
  { file: "sticker-3.webp", x: 375.8, y: 411.7, w: 175.8, h: 125 },
  { file: "sticker-4.webp", x: 653.3, y: 284.2, w: 134.2, h: 135.8 },
  { file: "sticker-5.webp", x: 969.2, y: 212.5, w: 134.2, h: 119.2 },
  { file: "sticker-6.webp", x: 139.2, y: 587.5, w: 141.7, h: 113.3 },
  { file: "sticker-7.webp", x: 827.5, y: 53.3, w: 134.2, h: 119.2 },
  { file: "sticker-8.webp", x: 1200, y: 39.2, w: 108.3, h: 136.7 },
  { file: "sticker-9.webp", x: 553.3, y: 50.8, w: 134.2, h: 166.7 },
  { file: "sticker-10.webp", x: 535.8, y: 515.8, w: 133.3, h: 154.2 },
  { file: "sticker-11.webp", x: 80.8, y: 335, w: 158.3, h: 156.7 },
  { file: "sticker-12.webp", x: 1188.3, y: 320.8, w: 145.8, h: 164.2 },
  { file: "sticker-13.webp", x: 840, y: 430, w: 220.8, h: 130 },
  { file: "sticker-14.webp", x: 1143.3, y: 588.3, w: 146.7, h: 127.5 },
  { file: "sticker-15.webp", x: 792.5, y: 615.8, w: 119.2, h: 130 },
]

export const STICKERS = LAYOUT.map(({ file, ...box }) => ({ ...box, src: byName[file] }))

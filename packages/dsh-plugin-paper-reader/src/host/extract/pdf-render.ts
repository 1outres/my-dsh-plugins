import { createCanvas } from "@napi-rs/canvas"
import type { FigureRegion } from "./pdf-figures"

/** One figure or table cut out of a rendered page. */
export interface RenderedFigure {
  readonly label: string
  readonly kind: "figure" | "table"
  readonly png: Uint8Array
  readonly width: number
  readonly height: number
}

interface RenderablePage {
  getViewport(options: { scale: number }): { width: number; height: number }
  render(options: { canvasContext: unknown; viewport: unknown; canvas: unknown }): {
    promise: Promise<void>
  }
  cleanup(): void
}

export interface RenderableDocument {
  getPage(pageNumber: number): Promise<RenderablePage>
}

const SCALE = 2.5
const WHITE = 244

/** Render the pages holding figures and crop each region, trimming the white margin around it. */
export async function renderFigureRegions(
  document: RenderableDocument,
  regions: readonly FigureRegion[],
): Promise<RenderedFigure[]> {
  const figures: RenderedFigure[] = []
  const byPage = new Map<number, FigureRegion[]>()
  for (const region of regions)
    byPage.set(region.page, [...(byPage.get(region.page) ?? []), region])
  for (const [pageIndex, pageRegions] of byPage) {
    const page = await document.getPage(pageIndex + 1)
    try {
      const viewport = page.getViewport({ scale: SCALE })
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height))
      const context = canvas.getContext("2d")
      context.fillStyle = "#ffffff"
      context.fillRect(0, 0, canvas.width, canvas.height)
      await page.render({ canvasContext: context, viewport, canvas }).promise
      for (const region of pageRegions) {
        const box = trim(context, {
          x: Math.max(0, Math.floor(region.x0 * SCALE)),
          y: Math.max(0, Math.floor(region.top * SCALE)),
          right: Math.min(canvas.width, Math.ceil(region.x1 * SCALE)),
          bottom: Math.min(canvas.height, Math.ceil(region.bottom * SCALE)),
        })
        if (box === null) continue
        const width = box.right - box.x
        const height = box.bottom - box.y
        const crop = createCanvas(width, height)
        crop.getContext("2d").drawImage(canvas, box.x, box.y, width, height, 0, 0, width, height)
        figures.push({
          label: region.label,
          kind: region.kind,
          png: new Uint8Array(await crop.encode("png")),
          width,
          height,
        })
      }
    } finally {
      page.cleanup()
    }
  }
  return figures
}

interface Box {
  x: number
  y: number
  right: number
  bottom: number
}

/** Shrink a box to the non-white pixels inside it, plus a small margin; null when blank. */
function trim(
  context: ReturnType<ReturnType<typeof createCanvas>["getContext"]>,
  box: Box,
): Box | null {
  const width = box.right - box.x
  const height = box.bottom - box.y
  if (width <= 4 || height <= 4) return null
  const { data } = context.getImageData(box.x, box.y, width, height)
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4
      if (
        (data[offset] ?? 255) < WHITE ||
        (data[offset + 1] ?? 255) < WHITE ||
        (data[offset + 2] ?? 255) < WHITE
      ) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  if (maxX < 0 || maxX - minX < 20 || maxY - minY < 20) return null
  const pad = 8
  return {
    x: box.x + Math.max(0, minX - pad),
    y: box.y + Math.max(0, minY - pad),
    right: box.x + Math.min(width, maxX + 1 + pad),
    bottom: box.y + Math.min(height, maxY + 1 + pad),
  }
}

import type { PdfLine } from "./pdf"

/** A caption that labels a figure or table: "Figure 3:", "Fig. 2.", "Table 1:". */
export const CAPTION_START = /^(figure|fig\.|table|tab\.)\s*(\d+)\s*[:.]/iu

/** Area of one PDF page holding a figure or table, in PDF points with a top-left origin. */
export interface FigureRegion {
  /** "Figure 3" or "Table 1". */
  readonly label: string
  readonly kind: "figure" | "table"
  /** Zero-based page index. */
  readonly page: number
  readonly x0: number
  readonly top: number
  readonly x1: number
  readonly bottom: number
}

export interface PageGeometry {
  readonly width: number
  readonly height: number
}

const MIN_HEIGHT = 30

export function figureLabel(text: string): { label: string; kind: "figure" | "table" } | null {
  const match = CAPTION_START.exec(text.trim())
  if (match === null) return null
  const table = /^tab/iu.test(match[1] ?? "")
  return { label: `${table ? "Table" : "Figure"} ${match[2]}`, kind: table ? "table" : "figure" }
}

const center = (line: PdfLine): number => (line.x0 + line.x1) / 2

/** Prose, not a figure's axis ticks or legend: several real words. */
export function looksLikeProse(text: string): boolean {
  const words = text.match(/[A-Za-z\u00C0-\u024F]{2,}/gu) ?? []
  const letters = (text.match(/[A-Za-z]/gu) ?? []).length
  return words.length >= 5 && letters >= text.replace(/\s/gu, "").length * 0.6
}

/**
 * Find the figure and table areas of one page from the caption positions: a
 * figure is the area above its caption, a table the area below it, each up to
 * the nearest full-width body text line of the same column (or the page edge).
 * Returns the areas and the text lines inside them (axis labels, table cells),
 * which are not body text.
 */
export function findFigureRegions(
  page: PageGeometry,
  lines: readonly PdfLine[],
  pageIndex: number,
  bodySize: number,
): { regions: FigureRegion[]; inside: Set<PdfLine> } {
  const regions: FigureRegion[] = []
  const inside = new Set<PdfLine>()
  if (lines.length === 0) return { regions, inside }
  const left = Math.min(...lines.map((line) => line.x0))
  const right = Math.max(...lines.map((line) => line.x1))
  const pageTop = Math.min(...lines.map((line) => line.y - line.size)) - 2
  const pageBottom = Math.max(...lines.map((line) => line.y)) + 4
  const captionLines = new Set<PdfLine>()
  for (const line of lines) if (figureLabel(line.text) !== null) captionLines.add(line)

  for (const [index, line] of lines.entries()) {
    const found = figureLabel(line.text)
    if (found === null) continue
    // The caption paragraph: this line and the lines right below it in the same column.
    const caption = [line]
    for (const next of lines.slice(index + 1)) {
      const last = caption[caption.length - 1] as PdfLine
      if (next.y <= last.y || next.y - last.y > last.size * 1.8) continue
      if (Math.abs(next.x0 - line.x0) > line.size * 3 && next.x0 > line.x0 + line.size * 3) continue
      if (next.x1 < line.x0 || next.x0 > Math.max(...caption.map((c) => c.x1))) continue
      if (figureLabel(next.text) !== null) break
      caption.push(next)
    }
    for (const member of caption) captionLines.add(member)
    const capX0 = Math.min(...caption.map((c) => c.x0))
    const capX1 = Math.max(...caption.map((c) => c.x1))
    const capTop = line.y - line.size
    const capBottom = (caption[caption.length - 1] as PdfLine).y
    const mid = page.width / 2
    const full = capX1 - capX0 > page.width * 0.55
    const col = full
      ? { x0: left, x1: right }
      : (capX0 + capX1) / 2 < mid
        ? { x0: left, x1: mid }
        : { x0: mid, x1: right }
    const colWidth = col.x1 - col.x0
    const inColumn = (candidate: PdfLine): boolean =>
      center(candidate) >= col.x0 && center(candidate) <= col.x1
    const bodyLine = (candidate: PdfLine): boolean =>
      !captionLines.has(candidate) &&
      inColumn(candidate) &&
      candidate.x1 - candidate.x0 >= colWidth * 0.6 &&
      Math.abs(candidate.size - bodySize) <= bodySize * 0.08 &&
      looksLikeProse(candidate.text)
    // Other captions bound a figure as well as prose does (two figures stacked in a column).
    const boundary = (candidate: PdfLine): boolean =>
      bodyLine(candidate) ||
      (captionLines.has(candidate) && !caption.includes(candidate) && inColumn(candidate))
    // Running headers in the top margin also bound a figure at the top of the page.
    const header = (candidate: PdfLine): boolean =>
      candidate.y < page.height * 0.1 && !captionLines.has(candidate)
    const aboveLines = lines.filter((c) => (boundary(c) || header(c)) && c.y <= capTop)
    const above = {
      top: aboveLines.length > 0 ? Math.max(...aboveLines.map((c) => c.y)) + 2 : pageTop,
      bottom: capTop - 1,
    }
    const footer = (candidate: PdfLine): boolean =>
      candidate.y - candidate.size > page.height * 0.92
    const belowLines = lines.filter((c) => (boundary(c) || footer(c)) && c.y - c.size >= capBottom)
    const below = {
      top: capBottom + 2,
      bottom:
        belowLines.length > 0 ? Math.min(...belowLines.map((c) => c.y - c.size)) - 2 : pageBottom,
    }
    // A figure sits above its caption; a table above or below it, depending on the style.
    const chosen =
      found.kind === "figure" || above.bottom - above.top >= below.bottom - below.top
        ? above
        : below
    const { top, bottom } = chosen
    if (bottom - top < MIN_HEIGHT) continue
    regions.push({ ...found, page: pageIndex, x0: col.x0 - 2, x1: col.x1 + 2, top, bottom })
    for (const candidate of lines) {
      if (captionLines.has(candidate) || !inColumn(candidate)) continue
      if (candidate.y - candidate.size >= top - 1 && candidate.y <= bottom + 1)
        inside.add(candidate)
    }
  }
  return { regions, inside }
}

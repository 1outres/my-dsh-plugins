import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs"
import { fail } from "../errors"
import type { SourceBlock, SourceDocument } from "../parse/document"
import { cleanInline, dehyphenateWraps, normalizeLineKey, removeRunningHeaders } from "./normalize"
import { type FigureRegion, findFigureRegions } from "./pdf-figures"
import { renderFigureRegions } from "./pdf-render"

/** One positioned PDF.js text item with a top-origin y coordinate. */
export interface PdfTextItem {
  readonly text: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly size: number
  readonly font: string
}

/** One reconstructed visual line. */
export interface PdfLine {
  readonly text: string
  readonly x0: number
  readonly x1: number
  readonly y: number
  readonly size: number
  readonly font: string
}

export interface PdfPage {
  readonly width: number
  readonly height: number
  readonly items: readonly PdfTextItem[]
}

interface RawItem {
  str?: unknown
  transform?: unknown
  width?: unknown
  height?: unknown
  fontName?: unknown
}

const KEYWORD_HEADING =
  /^(?:abstract|introduction|related works?|background|prior work|preliminaries|conclusions?|conclusions? and future works?|concluding remarks|discussion|limitations?|results?|experiments?|experimental (?:setup|results)|evaluation|user stud(?:y|ies)|methods?|methodology|approach|references|bibliography|acknowledge?ments?|appendi(?:x|ces)(?:\s+\S.*)?|supplementary materials?)$/iu
const NUMBERED_HEADING = /^(?:(\d{1,2})(?:\.\d{1,2}){0,3}\.?|[A-Z]\.?|[IVX]{1,5}\.)\s+(\S.*)$/u
const REFERENCE_START = /^\s*(?:\[(?:\d+|[A-Za-z]{2,}[A-Za-z0-9+]*\d*)\]|\d{1,3}\.)\s+/u
const RUN_IN_ABSTRACT = /^abstract\s*[—–\-:.]\s*(\S.*)$/iu
const EQUATION_NUMBER = /\(\s*\d{1,3}(?:\.\d{1,3})?[a-z]?\s*\)$/u
const RELATION = /[=≤≥<>∈→≈∝]/u
const MATH_SIGN = /[=≤≥<>∑∏∫√∈∀∃→←⇒±×·∂∇]|\\[a-z]+/u

/** Extract structured source blocks from PDF bytes with PDF.js; no rendering or OCR is used. */
export async function extractPdf(data: Uint8Array): Promise<SourceDocument> {
  let document: Awaited<ReturnType<typeof getDocument>["promise"]>
  try {
    document = await getDocument({
      data: new Uint8Array(data),
      isEvalSupported: false,
      disableFontFace: true,
      useSystemFonts: false,
      verbosity: 0,
    }).promise
  } catch (error) {
    fail(
      "extraction_failed",
      `PDF text extraction failed: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  try {
    const pages: PdfPage[] = []
    let stamp = ""
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
      const page = await document.getPage(pageNumber)
      const content = await page.getTextContent()
      const [, , width = 612, height = 792] = page.view
      const items: PdfTextItem[] = []
      for (const raw of content.items as RawItem[]) {
        if (typeof raw.str !== "string" || !Array.isArray(raw.transform)) continue
        const transform = raw.transform as number[]
        const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = transform
        if (Math.abs(b) > 0.01 || Math.abs(c) > 0.01) {
          // Rotated margin stamps (such as arXiv's) are metadata, not body text.
          if (pageNumber === 1) stamp += raw.str
          continue
        }
        const size = Math.abs(
          typeof raw.height === "number" && raw.height > 0 ? raw.height : d || a,
        )
        items.push({
          text: raw.str,
          x: e,
          y: height - f,
          width: typeof raw.width === "number" ? raw.width : 0,
          size,
          font: typeof raw.fontName === "string" ? raw.fontName : "",
        })
      }
      pages.push({ width, height, items })
      page.cleanup()
    }
    const info = await document.getMetadata().catch(() => ({ info: {} as Record<string, unknown> }))
    const regions: FigureRegion[] = []
    const laid = layoutDocument(pages, (info.info ?? {}) as Record<string, unknown>, stamp, regions)
    let figures: Awaited<ReturnType<typeof renderFigureRegions>> = []
    try {
      figures = await renderFigureRegions(
        document as unknown as Parameters<typeof renderFigureRegions>[0],
        regions,
      )
    } catch {
      // Figures are optional: a page that cannot be rendered still leaves the text.
    }
    return {
      ...laid,
      figures: figures.map((figure) => ({
        label: figure.label,
        kind: figure.kind,
        data: figure.png,
        mime: "image/png" as const,
        width: figure.width,
        height: figure.height,
      })),
    }
  } finally {
    await document.destroy()
  }
}

/** Render and cut out figure regions of a PDF given as bytes. */
export async function renderPdfRegions(
  data: Uint8Array,
  regions: readonly FigureRegion[],
): Promise<Awaited<ReturnType<typeof renderFigureRegions>>> {
  if (regions.length === 0) return []
  const document = await getDocument({
    data: new Uint8Array(data),
    isEvalSupported: false,
    verbosity: 0,
  }).promise
  try {
    return await renderFigureRegions(
      document as unknown as Parameters<typeof renderFigureRegions>[0],
      regions,
    )
  } finally {
    await document.destroy()
  }
}

/** Pure layout analysis used by extractPdf; exported for deterministic unit tests. */
export function layoutDocument(
  pages: readonly PdfPage[],
  info: Readonly<Record<string, unknown>> = {},
  stamp = "",
  regions: FigureRegion[] = [],
): SourceDocument {
  const rawLines = pages.map(pageToLines)
  const bodySize =
    Number(weightedMode(rawLines.flat().map((line) => [round(line.size), line.text.length]))) || 10
  // Text inside figures and tables (axis labels, cells) is not body text.
  const pageLines = rawLines.map((lines, pageIndex) => {
    const page = pages[pageIndex] as PdfPage
    const found = findFigureRegions(page, lines, pageIndex, bodySize)
    regions.push(...found.regions)
    return lines.filter((line) => !found.inside.has(line))
  })
  const all = pageLines.flat()
  const bodyFont = weightedMode(all.map((line) => [line.font, line.text.length]))

  const kept = removeRunningHeaders(
    pageLines.map((lines) => lines.map((line) => line.text)),
    (pageIndex, lineIndex) => {
      const count = pageLines[pageIndex]?.length ?? 0
      if (lineIndex <= 1) return "top"
      if (lineIndex >= count - 2) return "bottom"
      return "body"
    },
  )
  const filtered = pageLines.map((lines, pageIndex) => {
    const allowed = new Map<string, number>()
    for (const text of kept[pageIndex] ?? []) allowed.set(text, (allowed.get(text) ?? 0) + 1)
    return lines.filter((line) => {
      const left = allowed.get(line.text) ?? 0
      if (left === 0) return false
      allowed.set(line.text, left - 1)
      return !/^\d{1,4}$/u.test(line.text.trim())
    })
  })

  const title = documentTitle(info, filtered[0] ?? [])
  const blocks: SourceBlock[] = []
  let inReferences = false
  let paragraph: PdfLine[] = []
  const flush = (): void => {
    if (paragraph.length === 0) return
    const text = dehyphenateWraps(paragraph.map((line) => line.text).join("\n"))
      .replace(/\s*\n\s*/gu, " ")
      .trim()
    paragraph = []
    if (text === "") return
    const role = /^(?:figure|fig\.|table)\s*\d+/iu.test(text) ? "caption" : "body"
    blocks.push({ kind: "paragraph", text, role })
  }

  for (const [pageIndex, lines] of filtered.entries()) {
    let ordered = lines
    if (pageIndex === 0) ordered = dropFrontMatter(lines, title)
    let previous: PdfLine | undefined
    for (const line of ordered) {
      const text = cleanInline(line.text)
      if (text === "") continue
      const runIn = RUN_IN_ABSTRACT.exec(text)
      if (runIn?.[1] !== undefined && blocks.length === 0) {
        flush()
        blocks.push({ kind: "heading", text: "Abstract" })
        paragraph.push({ ...line, text: runIn[1] })
        previous = line
        continue
      }
      if (isHeading(text, line, bodySize, bodyFont, inReferences)) {
        flush()
        blocks.push({ kind: "heading", text })
        const stripped = stripNumbering(text)
        if (/^(?:references|bibliography)$/iu.test(stripped)) inReferences = true
        else if (inReferences) inReferences = false
        previous = undefined
        continue
      }
      if (!inReferences && isDisplayEquation(text, line, bodySize)) {
        flush()
        blocks.push({ kind: "equation", text, format: "text" })
        previous = undefined
        continue
      }
      if (previous !== undefined && startsNewParagraph(previous, line, bodySize, inReferences)) {
        flush()
      }
      paragraph.push({ ...line, text })
      previous = line
    }
    flush()
  }
  flush()

  if (!blocks.some((block) => block.kind === "paragraph" && block.text.length > 40)) {
    fail(
      "extraction_failed",
      "PDF text extraction found no body text. This may be a scanned PDF; OCR is not included.",
    )
  }
  const arxivId = /arXiv:\s*([0-9]{4}\.[0-9]{4,5})(?:v\d+)?/iu.exec(stamp)?.[1] ?? null
  const arxivYear = arxivId === null ? null : 2000 + Number(arxivId.slice(0, 2))
  const date = typeof info.CreationDate === "string" ? info.CreationDate : ""
  const infoYear = /(?:19|20)\d{2}/u.exec(date)?.[0]
  const authorText = typeof info.Author === "string" ? info.Author : ""
  return {
    metadata: {
      title,
      authors: authorText
        .split(/;|,|\band\b/iu)
        .map(cleanInline)
        .filter((author) => author.length > 1),
      year: arxivYear ?? (infoYear === undefined ? null : Number(infoYear)),
      doi: null,
      arxivId,
    },
    blocks,
  }
}

export function pageToLines(page: PdfPage): PdfLine[] {
  const items = page.items.filter((item) => item.text.trim() !== "")
  if (items.length === 0) return []
  const middle = page.width / 2
  const chars = (list: readonly PdfTextItem[]): number =>
    list.reduce((sum, item) => sum + item.text.length, 0)
  const left = items.filter((item) => item.x + item.width <= middle + 2)
  const right = items.filter((item) => item.x >= middle - 2)
  const crossing = items.filter((item) => !left.includes(item) && !right.includes(item))
  const total = chars(items)
  const twoColumn =
    chars(left) > total * 0.2 && chars(right) > total * 0.2 && chars(crossing) < total * 0.3
  if (!twoColumn) return clusterLines(items)
  const leftLines = clusterLines(left)
  const rightLines = clusterLines(right)
  const spanning = clusterLines(crossing)
  const columnTop = Math.min(...[...leftLines, ...rightLines].map((line) => line.y))
  return [
    ...spanning.filter((line) => line.y < columnTop),
    ...leftLines,
    ...rightLines,
    ...spanning.filter((line) => line.y >= columnTop),
  ]
}

/** Cluster items into lines by y tolerance derived from the median font height. */
export function clusterLines(items: readonly PdfTextItem[]): PdfLine[] {
  const visible = items.filter((item) => item.text.trim() !== "")
  if (visible.length === 0) return []
  const sizes = visible.map((item) => item.size).sort((a, b) => a - b)
  const median = sizes[Math.floor(sizes.length / 2)] ?? 10
  const tolerance = Math.max(1.5, median * 0.4)
  const sorted = [...visible].sort((a, b) => a.y - b.y || a.x - b.x)
  const groups: { y: number; items: PdfTextItem[] }[] = []
  for (const item of sorted) {
    const group = groups.find((candidate) => Math.abs(candidate.y - item.y) <= tolerance)
    if (group === undefined) groups.push({ y: item.y, items: [item] })
    else group.items.push(item)
  }
  return groups
    .map((group) => {
      const parts = group.items.sort((a, b) => a.x - b.x)
      let text = ""
      let end = Number.NEGATIVE_INFINITY
      for (const part of parts) {
        const gap = part.x - end
        if (
          text !== "" &&
          !/\s$/u.test(text) &&
          !/^\s/u.test(part.text) &&
          gap > part.size * 0.12
        ) {
          text += " "
        }
        text += part.text
        end = Math.max(end, part.x + part.width)
      }
      const main = parts.reduce((best, part) =>
        part.text.trim().length > best.text.trim().length ? part : best,
      )
      const dominantFont = weightedMode(parts.map((part) => [part.font, part.text.length]))
      const dominantSize = weightedMode(parts.map((part) => [round(part.size), part.text.length]))
      return {
        text: text.replace(/\s+/gu, " ").trim(),
        x0: parts[0]?.x ?? 0,
        x1: end,
        y: main.y,
        size: Number(dominantSize) || main.size,
        font: dominantFont,
      }
    })
    .filter((line) => line.text !== "")
    .sort((a, b) => a.y - b.y)
}

function isHeading(
  text: string,
  line: PdfLine,
  bodySize: number,
  bodyFont: string,
  inReferences: boolean,
): boolean {
  if (text.length > 100 || /[,;]$/u.test(text)) return false
  const stripped = stripNumbering(text)
  const distinct = line.font !== bodyFont || line.size > bodySize * 1.08
  if (
    KEYWORD_HEADING.test(stripped) &&
    (distinct || stripped !== text || /^[A-Z\s]+$/u.test(text))
  ) {
    return true
  }
  if (/\.$/u.test(text) && !/^(?:\d{1,2}|[A-Z])\.?$/u.test(text)) return false
  const words = text.split(/\s+/u).length
  const numbered = NUMBERED_HEADING.exec(text)
  if (numbered !== null) {
    const first = numbered[1] === undefined ? 0 : Number(numbered[1])
    const rest = numbered[2] ?? ""
    const letterNumbered = numbered[1] === undefined
    if (
      first <= 20 &&
      /^[A-Z]/u.test(rest) &&
      /[A-Za-z]{3,}/u.test(rest) &&
      !RELATION.test(rest) &&
      !MATH_SIGN.test(rest) &&
      words <= 14 &&
      distinct &&
      !/\b(?:19|20)\d{2}\b/u.test(rest) &&
      (!inReferences || letterNumbered)
    ) {
      return true
    }
  }
  const letters = text.replace(/[^A-Za-z]/gu, "").length
  return (
    !inReferences &&
    line.size >= bodySize * 1.2 &&
    words <= 15 &&
    /[A-Za-z]{3}/u.test(text) &&
    letters >= text.replace(/\s/gu, "").length * 0.7 &&
    !MATH_SIGN.test(text) &&
    !/[()]/u.test(text)
  )
}

function isDisplayEquation(text: string, line: PdfLine, bodySize: number): boolean {
  if (!EQUATION_NUMBER.test(text) || !RELATION.test(text)) return false
  const proseWords = text.match(/\b[a-z]{4,}\b/gu)?.length ?? 0
  return proseWords < 4 && line.size <= bodySize * 1.5
}

function startsNewParagraph(
  previous: PdfLine,
  line: PdfLine,
  bodySize: number,
  inReferences: boolean,
): boolean {
  if (inReferences && REFERENCE_START.test(line.text)) return true
  const gap = line.y - previous.y
  if (gap < 0 || gap > Math.max(previous.size, line.size, bodySize) * 1.75) return true
  if (Math.abs(line.size - previous.size) > bodySize * 0.2) return true
  if (/^(?:figure|fig\.|table)\s*\d+/iu.test(line.text)) return true
  return false
}

function dropFrontMatter(lines: readonly PdfLine[], title: string | null): PdfLine[] {
  const abstractAt = lines.findIndex((line) => {
    const text = cleanInline(line.text)
    return /^abstract$/iu.test(stripNumbering(text)) || RUN_IN_ABSTRACT.test(text)
  })
  const titleKey = title === null ? "" : normalizeLineKey(title)
  const withoutTitle = lines.filter((line) => {
    const key = normalizeLineKey(line.text)
    return key === "" || titleKey === "" || !titleKey.includes(key) || key.length < 8
  })
  if (abstractAt <= 0) return withoutTitle
  const abstractLine = lines[abstractAt]
  return withoutTitle.filter(
    (line) => abstractLine === undefined || line.y >= abstractLine.y || line.x0 > abstractLine.x1,
  )
}

function documentTitle(
  info: Readonly<Record<string, unknown>>,
  firstPage: readonly PdfLine[],
): string | null {
  const infoTitle = typeof info.Title === "string" ? cleanInline(info.Title) : ""
  if (
    infoTitle.length > 5 &&
    !/^(?:untitled|microsoft word|.*\.(?:dvi|tex|docx?|pdf))/iu.test(infoTitle)
  ) {
    return infoTitle
  }
  const top = firstPage.slice(0, Math.max(8, Math.ceil(firstPage.length / 3)))
  const largest = Math.max(0, ...top.map((line) => line.size))
  if (largest === 0) return null
  const lines = top.filter((line) => line.size >= largest * 0.95)
  const text = cleanInline(
    lines
      .slice(0, 3)
      .map((line) => line.text)
      .join(" "),
  )
  return text === "" ? null : text
}

function stripNumbering(text: string): string {
  return text
    .trim()
    .replace(/^(?:\d{1,2}(?:\.\d{1,2}){0,3}\.?|[A-Z]\.|[IVX]{1,5}\.)\s+/u, "")
    .replace(/[.:]\s*$/u, "")
}

function round(value: number): string {
  return (Math.round(value * 2) / 2).toFixed(1)
}

function weightedMode(entries: readonly (readonly [string, number])[]): string {
  const totals = new Map<string, number>()
  for (const [key, weight] of entries) totals.set(key, (totals.get(key) ?? 0) + weight)
  let best = ""
  let bestWeight = -1
  for (const [key, weight] of totals) {
    if (weight > bestWeight) {
      best = key
      bestWeight = weight
    }
  }
  return best
}

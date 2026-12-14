import type { SourceBlock, SourceDocument } from "../parse/document"
import { cleanInline } from "./normalize"
import { type FigureRegion, figureLabel } from "./pdf-figures"

/** One layout block from the paper-ocr server (PDF points, top-left origin). */
export interface OcrBlock {
  readonly order: number
  readonly label: string
  readonly bbox: readonly [number, number, number, number]
  readonly text: string
}

export interface OcrPage {
  readonly index: number
  readonly width: number
  readonly height: number
  readonly blocks: readonly OcrBlock[]
}

export interface OcrPort {
  available(): Promise<boolean>
  parse(path: string, signal?: AbortSignal): Promise<readonly OcrPage[]>
}

/** Layout labels that are page furniture, never the paper's text. */
const FURNITURE = new Set([
  "header",
  "footer",
  "number",
  "page_number",
  "aside_text",
  "seal",
  "header_image",
  "footer_image",
  "formula_number",
  "vision_footnote",
  "vertical_text",
  "content",
])
const VISUALS = new Set(["image", "chart", "figure", "table"])
const CAPTIONS = new Set([
  "figure_title",
  "table_title",
  "chart_title",
  "figure_caption",
  "table_caption",
])
const HEADINGS = new Set(["paragraph_title", "title", "section_title"])

const SYMBOLS: Readonly<Record<string, string>> = {
  rightarrow: "→",
  to: "→",
  leftarrow: "←",
  Rightarrow: "⇒",
  Leftarrow: "⇐",
  leftrightarrow: "↔",
  times: "×",
  cdot: "·",
  leq: "≤",
  le: "≤",
  geq: "≥",
  ge: "≥",
  neq: "≠",
  approx: "≈",
  sim: "~",
  pm: "±",
  infty: "∞",
  mu: "μ",
  alpha: "α",
  beta: "β",
  gamma: "γ",
  delta: "δ",
  epsilon: "ε",
  lambda: "λ",
  sigma: "σ",
  tau: "τ",
  theta: "θ",
  pi: "π",
  Delta: "Δ",
  ldots: "…",
  dots: "…",
  circ: "°",
  "%": "%",
}

/**
 * Inline math the OCR model writes as LaTeX ("$ \\rightarrow $", "$ 3.3\\,\\mu\\mathrm{s} $"):
 * simple symbols and units become plain text; anything else keeps its LaTeX.
 */
export function inlineMath(text: string): string {
  return text.replace(/\$\s*([^$]{1,120}?)\s*\$/gu, (whole, body: string) => {
    const converted = body
      .replace(/\\[,;: ]/gu, " ")
      .replace(/\\([A-Za-z]+|%)/gu, (all, name: string) => {
        // "\\mu\\mathrm{s}" reads "\\mu" then "\\mathrm": match a known symbol at the start.
        const known = Object.keys(SYMBOLS)
          .filter((key) => name.startsWith(key))
          .sort((x, y) => y.length - x.length)[0]
        if (known === undefined) return all
        return name === known ? (SYMBOLS[known] ?? all) : all
      })
      .replace(/\\(?:mathrm|text|textrm|mathit|operatorname)\{([^{}]*)\}/gu, "$1")
      .replace(/\{\s*\}/gu, "")
      .replace(/\s+/gu, " ")
      .trim()
    return /[\\^_{}]/u.test(converted) ? whole : converted
  })
}

/** Strip markdown emphasis and heading marks that a VLM may emit around plain text. */
function plain(text: string): string {
  return cleanInline(
    inlineMath(text)
      .replace(/^#{1,6}\s+/gmu, "")
      .replace(/\*\*(.+?)\*\*/gu, "$1")
      .replace(/(?<![\w*])\*(?!\s)(.+?)\*(?![\w*])/gu, "$1"),
  )
}

/**
 * Turn OCR layout blocks into a source document: headings, paragraphs,
 * captions, equations and code in reading order, page furniture dropped, and
 * the regions of figures and tables (matched to their captions) to cut out.
 */
export function ocrToDocument(
  pages: readonly OcrPage[],
  metadata: SourceDocument["metadata"],
  regions: FigureRegion[],
): SourceDocument {
  const blocks: SourceBlock[] = []
  let title = metadata.title
  let abstractSeen = false
  for (const page of [...pages].sort((a, b) => a.index - b.index)) {
    // Visuals waiting for their caption on this page, and a caption waiting for its table.
    let pending: OcrBlock[] = []
    let waiting: { label: string; kind: "figure" | "table" } | null = null
    const claim = (label: string, kind: "figure" | "table", visuals: readonly OcrBlock[]): void => {
      if (visuals.length === 0) return
      regions.push({
        label,
        kind,
        page: page.index,
        x0: Math.min(...visuals.map((v) => v.bbox[0])) - 2,
        top: Math.min(...visuals.map((v) => v.bbox[1])) - 2,
        x1: Math.max(...visuals.map((v) => v.bbox[2])) + 2,
        bottom: Math.max(...visuals.map((v) => v.bbox[3])) + 2,
      })
    }
    for (const block of [...page.blocks].sort((a, b) => a.order - b.order)) {
      const label = block.label.toLowerCase()
      if (FURNITURE.has(label)) continue
      if (VISUALS.has(label)) {
        if (waiting !== null) {
          claim(waiting.label, waiting.kind, [block])
          waiting = null
        } else {
          pending.push(block)
        }
        continue
      }
      const isFormula = label === "formula" || label === "display_formula"
      const text = isFormula || label === "algorithm" ? block.text.trim() : plain(block.text)
      if (text === "") continue
      if (label === "doc_title") {
        title ??= text
        continue
      }
      if (CAPTIONS.has(label) || (figureLabel(text) !== null && label === "text")) {
        const found = figureLabel(text)
        if (found !== null) {
          if (pending.length > 0) claim(found.label, found.kind, pending)
          else waiting = found
          pending = []
        }
        blocks.push({ kind: "paragraph", text, role: "caption" })
        continue
      }
      if (HEADINGS.has(label)) {
        blocks.push({ kind: "heading", text })
        if (/^abstract$/iu.test(text)) abstractSeen = true
        continue
      }
      if (label === "abstract") {
        if (!abstractSeen) {
          blocks.push({ kind: "heading", text: "Abstract" })
          abstractSeen = true
        }
        blocks.push({
          kind: "paragraph",
          text: text.replace(/^abstract[\s.:—–-]*/iu, ""),
          role: "body",
        })
        continue
      }
      if (isFormula) {
        blocks.push({ kind: "equation", text, format: "latex" })
        continue
      }
      if (label === "algorithm" || label === "code") {
        blocks.push({ kind: "code", text, language: null })
        continue
      }
      // text, reference, reference_content, footnote, list, … are paragraphs.
      blocks.push({ kind: "paragraph", text, role: "body" })
    }
  }
  return { metadata: { ...metadata, title }, blocks }
}

/** HTTP client of the paper-ocr server. */
export class HttpOcrClient implements OcrPort {
  readonly #url: () => string
  readonly #timeoutMs: () => number

  constructor(url: () => string, timeoutMs: () => number) {
    this.#url = url
    this.#timeoutMs = timeoutMs
  }

  async available(): Promise<boolean> {
    try {
      const response = await fetch(`${this.#url().replace(/\/+$/u, "")}/health`, {
        signal: AbortSignal.timeout(3000),
      })
      return response.ok
    } catch {
      return false
    }
  }

  async parse(path: string, signal?: AbortSignal): Promise<readonly OcrPage[]> {
    const timeout = AbortSignal.timeout(this.#timeoutMs())
    const response = await fetch(`${this.#url().replace(/\/+$/u, "")}/parse`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path }),
      signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
    })
    const body = (await response.json().catch(() => ({}))) as {
      ok?: boolean
      error?: string
      pages?: OcrPage[]
    }
    if (!response.ok || body.ok !== true || !Array.isArray(body.pages)) {
      throw new Error(body.error ?? `OCR failed with HTTP ${response.status}`)
    }
    return body.pages
  }
}

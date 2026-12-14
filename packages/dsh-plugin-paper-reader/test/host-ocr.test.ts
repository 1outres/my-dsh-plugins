import { describe, expect, it } from "vitest"
import { inlineMath, type OcrBlock, ocrToDocument } from "../src/host/extract/ocr"
import type { FigureRegion } from "../src/host/extract/pdf-figures"

const meta = { title: null, authors: [], year: null, doi: null, arxivId: null }
let order = 0
function block(
  label: string,
  text = "",
  bbox: [number, number, number, number] = [50, 50, 300, 60],
): OcrBlock {
  return { order: order++, label, bbox, text }
}

describe("ocrToDocument", () => {
  it("maps layout labels to headings, paragraphs, captions and equations, dropping page furniture", () => {
    const regions: FigureRegion[] = []
    const document = ocrToDocument(
      [
        {
          index: 0,
          width: 612,
          height: 792,
          blocks: [
            block("header", "HotNets ’26, Salt Lake City"),
            block("doc_title", "The NIC Needs an Operating System"),
            block("abstract", "Abstract — Modern NICs are **shared** computers."),
            block("paragraph_title", "1 Introduction"),
            block("text", "The NIC is no longer simple."),
            block("image", "", [60, 100, 290, 200]),
            block("chart", "", [60, 205, 290, 260]),
            block("figure_title", "Figure 1: Latency over time."),
            block("table_title", "Table 1: Primitives."),
            block("table", "<table>…</table>", [55, 300, 295, 400]),
            block("display_formula", "\\frac{a}{b}"),
            block("formula_number", "(1)"),
            block("footer", "3"),
          ],
        },
      ],
      meta,
      regions,
    )
    expect(document.metadata.title).toBe("The NIC Needs an Operating System")
    expect(document.blocks).toEqual([
      { kind: "heading", text: "Abstract" },
      { kind: "paragraph", text: "Modern NICs are shared computers.", role: "body" },
      { kind: "heading", text: "1 Introduction" },
      { kind: "paragraph", text: "The NIC is no longer simple.", role: "body" },
      { kind: "paragraph", text: "Figure 1: Latency over time.", role: "caption" },
      { kind: "paragraph", text: "Table 1: Primitives.", role: "caption" },
      { kind: "equation", text: "\\frac{a}{b}", format: "latex" },
    ])
    expect(regions.map((r) => [r.label, r.kind, r.top, r.bottom])).toEqual([
      ["Figure 1", "figure", 98, 262],
      ["Table 1", "table", 298, 402],
    ])
  })
})

describe("inlineMath", () => {
  it("turns simple LaTeX symbols and units into text and keeps real formulas", () => {
    expect(inlineMath("• Networks  $ \\rightarrow $ Network adapters")).toBe(
      "• Networks  → Network adapters",
    )
    expect(inlineMath("by up to $ 3.3\\,\\mu\\mathrm{s} $ (1.64x)")).toBe("by up to 3.3 μs (1.64x)")
    expect(inlineMath("where $ x_{i}^{2} $ grows")).toBe("where $ x_{i}^{2} $ grows")
  })
})

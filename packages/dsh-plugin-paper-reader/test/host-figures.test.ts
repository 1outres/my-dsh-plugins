import { access, readFile } from "node:fs/promises"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { extractHtml } from "../src/host/extract/html"
import type { PdfLine } from "../src/host/extract/pdf"
import { figureLabel, findFigureRegions, looksLikeProse } from "../src/host/extract/pdf-figures"
import { backfillFigures } from "../src/host/figures-backfill"
import type { SourceFigure } from "../src/host/parse/document"
import { attachFigures } from "../src/host/parse/figures"
import { atomicWrite } from "../src/host/paths"
import { FakeClock, makeRecord, makeSection, openStore, sentence, tempDir } from "./host-support"

const PAGE = { width: 612, height: 792 }
const prose = "This sentence is ordinary body text that runs across the column width"
function line(text: string, x0: number, x1: number, y: number, size = 10): PdfLine {
  return { text, x0, x1, y, size, font: "f" }
}

describe("figureLabel", () => {
  it("reads figure and table captions, not references to them", () => {
    expect(figureLabel("Figure 3: Architecture.")).toEqual({ label: "Figure 3", kind: "figure" })
    expect(figureLabel("Fig. 2. Results")).toEqual({ label: "Figure 2", kind: "figure" })
    expect(figureLabel("Table 1: Primitives")).toEqual({ label: "Table 1", kind: "table" })
    expect(figureLabel("Figure 3 shows the design")).toBeNull()
  })

  it("tells prose from axis labels", () => {
    expect(looksLikeProse(prose)).toBe(true)
    expect(looksLikeProse("0 1 2 3 4 5 6 7 8 9")).toBe(false)
    expect(looksLikeProse("P50 P95 P99 P99.9")).toBe(false)
  })
})

describe("findFigureRegions", () => {
  it("takes the area above a figure caption up to the prose above, in its column", () => {
    const lines = [
      line("Running Header Title", 54, 175, 60, 8),
      line(prose, 54, 296, 100),
      line("10 7.5 5 2.5", 60, 90, 150, 7),
      line("Time (s)", 150, 190, 200, 7),
      line("Figure 1: Latency over time.", 54, 294, 230, 9),
      line(prose, 330, 560, 150),
    ]
    const { regions, inside } = findFigureRegions(PAGE, lines, 0, 10)
    expect(regions).toHaveLength(1)
    expect(regions[0]).toMatchObject({ label: "Figure 1", page: 0 })
    expect(regions[0]?.top).toBeGreaterThan(100)
    expect(regions[0]?.bottom).toBeLessThan(230 - 9)
    expect(regions[0]?.x1).toBeLessThan(320)
    expect([...inside].map((l) => l.text)).toEqual(["10 7.5 5 2.5", "Time (s)"])
  })

  it("stops at the running header for a figure at the top of the page", () => {
    const lines = [
      line("Running Header Title", 54, 175, 60, 8),
      line("axis 1 2 3", 60, 90, 120, 7),
      line("Figure 2: Something.", 54, 294, 230, 9),
    ]
    expect(findFigureRegions(PAGE, lines, 0, 10).regions[0]?.top).toBeGreaterThan(60)
  })

  it("finds a table above or below its caption, whichever holds it", () => {
    const cells = [100, 112, 124, 136, 148].map((y) =>
      line("occupancy Share of pool capacity the consumer holds", 54, 294, y, 9),
    )
    const below = [line(prose, 54, 296, 190), line(prose, 54, 296, 202)]
    const lines = [...cells, line("Table 1: Primitives.", 54, 294, 165, 9), ...below]
    const { regions, inside } = findFigureRegions(PAGE, lines, 0, 10)
    expect(regions[0]).toMatchObject({ label: "Table 1", kind: "table" })
    expect(regions[0]?.bottom).toBeLessThan(165)
    expect(inside.size).toBe(cells.length)
  })

  it("skips a caption with no room for a figure", () => {
    const lines = [line(prose, 54, 296, 200), line("Figure 9: Tiny.", 54, 294, 215, 9)]
    expect(findFigureRegions(PAGE, lines, 0, 10).regions).toEqual([])
  })
})

function figure(label: string): SourceFigure {
  return {
    label,
    kind: "figure",
    data: new TextEncoder().encode(label),
    mime: "image/png",
    width: 10,
    height: 5,
  }
}

describe("attachFigures", () => {
  it("places each figure right before its caption, once", () => {
    const sections = [
      makeSection("s1", "results", "Results", 0, [
        sentence("a", "Body text."),
        { kind: "sentence", id: "c1", role: "caption", en: "Figure 1: Latency.", ja: null },
        { kind: "sentence", id: "c2", role: "caption", en: "Figure 7: Missing image.", ja: null },
      ]),
    ]
    const { sections: out, files } = attachFigures(sections, [
      figure("Figure 1"),
      figure("Figure 4"),
    ])
    expect(out[0]?.blocks.map((b) => b.id)).toEqual(["a", "fig-figure-1", "c1", "c2"])
    expect(files).toEqual([{ file: "figure-1.png", data: new TextEncoder().encode("Figure 1") }])
    expect(attachFigures(out, [figure("Figure 1")]).files).toEqual([])
  })
})

describe("extractHtml figures", () => {
  it("resolves the first image of each captioned figure against <base>", () => {
    const body = `<p>${"Long paragraph text. ".repeat(200)}</p>`
    const html = `<html><head><base href="/html/1706.03762v7/"></head><body><article>
      <h2>Intro</h2>${body}
      <figure><img src="x1.png"><figcaption>Figure 1: The model.</figcaption></figure>
      <figure><img src="x2.png"><figcaption>An unlabeled picture.</figcaption></figure>
    </article></body></html>`
    const document = extractHtml(
      html,
      "https://arxiv.org/abs/1706.03762",
      "https://arxiv.org/html/1706.03762",
    )
    expect(document.figureRefs).toEqual([
      { label: "Figure 1", url: "https://arxiv.org/html/1706.03762v7/x1.png" },
    ])
  })
})

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

describe("backfillFigures", () => {
  it("adds figures to a saved PDF paper once, leaving its text and translations", async () => {
    const dir = await tempDir()
    cleanups.push(dir.cleanup)
    const store = await openStore(dir.path, new FakeClock())
    const record = makeRecord({
      id: "p1",
      sections: [
        makeSection("s1", "results", "Results", 0, [
          sentence("a", "Body.", "本文。"),
          {
            kind: "sentence",
            id: "c1",
            role: "caption",
            en: "Figure 1: Latency.",
            ja: "図1: 遅延。",
          },
        ]),
      ],
    })
    await store.create(record)
    await atomicWrite(store.sourcePath("p1", "pdf"), new Uint8Array([1]))
    let calls = 0
    const extractPdf = async () => {
      calls++
      return {
        metadata: { title: null, authors: [], year: null, doi: null, arxivId: null },
        blocks: [],
        figures: [figure("Figure 1")],
      }
    }
    expect(await backfillFigures({ store, extractPdf })).toBe(1)
    const blocks = store.get("p1")?.sections[0]?.blocks ?? []
    expect(blocks.map((b) => b.kind)).toEqual(["sentence", "figure", "sentence"])
    expect(blocks[2]).toMatchObject({ ja: "図1: 遅延。" })
    expect(await readFile(join(store.figureDir("p1"), "figure-1.png"), "utf8")).toBe("Figure 1")
    await access(join(store.figureDir("p1"), ".checked"))
    expect(await backfillFigures({ store, extractPdf })).toBe(0)
    expect(calls).toBe(1)
  })
})

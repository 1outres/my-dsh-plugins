import { describe, expect, it } from "vitest"
import { blocksFromText, isCodeText, isEquationText } from "../src/host/parse/blocks"
import { parseDocument } from "../src/host/parse/document"
import { planBatches } from "../src/host/translate/worker"

const ids = () => {
  let n = 0
  return (kind: string) => `${kind[0]}${++n}`
}

describe("block detection", () => {
  it("keeps display equations and code verbatim", () => {
    expect(isEquationText("\\[ E = mc^2 \\]")).toBe(true)
    expect(isEquationText("FFN(x) = max(0, xW1 + b1)W2 + b2 (2)")).toBe(true)
    expect(isCodeText("```python\nprint(1)\n```")).toBe(true)
    expect(isCodeText("def f(x):\n    return x;")).toBe(true)
  })

  it("does not mistake prose ending in a number for an equation", () => {
    expect(isEquationText("We evaluate the reader on three datasets (3)")).toBe(false)
    expect(isCodeText("Our class of models is simple. It works.")).toBe(false)
  })

  it("marks captions and keeps body text translatable", () => {
    const blocks = blocksFromText("Figure 1: Overview. It shows flow.", "body", ids())
    expect(blocks).toEqual([
      { kind: "sentence", id: "s1", role: "caption", en: "Figure 1: Overview.", ja: null },
      { kind: "sentence", id: "s2", role: "caption", en: "It shows flow.", ja: null },
    ])
    const code = blocksFromText("```js\nconst a = 1;\n```", "body", ids())
    expect(code).toEqual([{ kind: "code", id: "c1", text: "const a = 1;", language: "js" }])
  })
})

describe("parseDocument", () => {
  it("excludes equations, code, and references from translation batches", async () => {
    const parsed = await parseDocument({
      metadata: { title: "T", authors: ["A B"], year: 2024, doi: null, arxivId: null },
      blocks: [
        { kind: "heading", text: "1 Introduction" },
        { kind: "paragraph", text: "First sentence. Second sentence." },
        { kind: "equation", text: "a = b", format: "text" },
        { kind: "code", text: "x();", language: "js" },
        { kind: "paragraph", text: "Table 1: Scores per task.", role: "caption" },
        { kind: "heading", text: "References" },
        { kind: "paragraph", text: "[1] A. Author. A paper. 2020.\n[2] B. Author. Another. 2021." },
      ],
    })
    const batches = planBatches(parsed.sections, 12)
    const translatable = batches.flat().map((item) => item.en)
    expect(translatable).toEqual([
      "First sentence.",
      "Second sentence.",
      "Table 1: Scores per task.",
    ])
    expect(parsed.references.map((reference) => [reference.label, reference.text])).toEqual([
      ["[1]", "A. Author. A paper. 2020."],
      ["[2]", "B. Author. Another. 2021."],
    ])
    const intro = parsed.sections.find((section) => section.bucket === "introduction")
    expect(intro?.blocks.map((block) => block.kind)).toEqual([
      "sentence",
      "sentence",
      "equation",
      "code",
      "sentence",
    ])
    const refs = parsed.sections.find((section) => section.bucket === "references")
    expect(refs?.blocks).toEqual([])
    expect(refs?.referenceIds).toEqual(["r000001", "r000002"])
  })

  it("skips the title heading and orders sections by bucket with original headings", async () => {
    const parsed = await parseDocument({
      metadata: { title: "My Paper", authors: [], year: null, doi: null, arxivId: null },
      blocks: [
        { kind: "heading", text: "My Paper" },
        { kind: "heading", text: "1 Introduction" },
        { kind: "paragraph", text: "Intro text here." },
        { kind: "heading", text: "5. User Study" },
        { kind: "paragraph", text: "We ran a study." },
        { kind: "heading", text: "Abstract" },
        { kind: "paragraph", text: "Short abstract." },
      ],
    })
    expect(parsed.sections.map((section) => [section.bucket, section.originalHeading])).toEqual([
      ["abstract", "Abstract"],
      ["results", "5. User Study"],
      ["introduction", "1 Introduction"],
    ])
  })

  it("drops the paper title heading and a leading licence note", async () => {
    const parsed = await parseDocument({
      metadata: {
        title: "Attention Is All You Need",
        authors: [],
        year: null,
        doi: null,
        arxivId: null,
      },
      blocks: [
        { kind: "paragraph", text: "Permission is granted to reproduce the figures." },
        { kind: "heading", text: "Attention Is All You Need" },
        { kind: "heading", text: "Abstract" },
        { kind: "paragraph", text: "We propose a model." },
        { kind: "heading", text: "3 Model" },
        { kind: "paragraph", text: "It has layers." },
      ],
    } as never)
    // The licence note before the title is front matter, not the paper's content.
    expect(parsed.sections.map((section) => [section.bucket, section.originalHeading])).toEqual([
      ["abstract", "Abstract"],
      ["method", "3 Model"],
    ])
  })

  it("moves figure pages printed after the bibliography into a translated appendix", async () => {
    const parsed = await parseDocument({
      metadata: { title: "T", authors: [], year: null, doi: null, arxivId: null },
      blocks: [
        { kind: "heading", text: "1 Introduction" },
        { kind: "paragraph", text: "Intro sentence." },
        { kind: "heading", text: "References" },
        { kind: "paragraph", text: "[1] A. Author. A paper. 2016." },
        { kind: "paragraph", text: "[2] B. Author. Another paper,\ncontinued title. 2017." },
        { kind: "paragraph", text: "Input-Input Layer5" },
        { kind: "paragraph", text: "Figure 3: An example of attention. Heads differ." },
      ],
    } as never)
    expect(parsed.references.map((reference) => reference.text)).toEqual([
      "A. Author. A paper. 2016.",
      "B. Author. Another paper, continued title. 2017.",
    ])
    const appendix = parsed.sections.find((section) => section.bucket === "appendix")
    expect(appendix?.originalHeading).toBe("(untitled)")
    expect(
      appendix?.blocks.map((block) => (block.kind === "sentence" ? block.en : block.kind)),
    ).toEqual(["Input-Input Layer5", "Figure 3: An example of attention.", "Heads differ."])
    expect(parsed.sections.at(-1)?.bucket).toBe("references")
  })
})

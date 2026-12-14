import { describe, expect, it } from "vitest"
import { PaperReaderOperationError } from "../src/host/errors"
import { extractPdf } from "../src/host/extract/pdf"
import { parseDocument } from "../src/host/parse/document"
import { makePdf, type PdfTextLine } from "./host-support"

function column(x: number, top: number, texts: readonly string[], bold = false): PdfTextLine[] {
  return texts.map((text, index) => ({ text, x, y: top - index * 12, bold }))
}

const header: PdfTextLine = { text: "Preprint under review", x: 250, y: 770, size: 8 }

describe("extractPdf", () => {
  it("reads two columns in order, joins wraps, dehyphenates, and drops running headers", async () => {
    const page1: PdfTextLine[] = [
      header,
      { text: "Sentence Aligned Reading", x: 180, y: 720, size: 17 },
      { text: "Abstract", x: 280, y: 680, size: 12, bold: true },
      ...column(60, 660, [
        "We present a reader that aligns",
        "English and Japanese sentences.",
        "It keeps every claim intact and",
        "never summarizes the source text.",
      ]),
      { text: "1 Introduction", x: 60, y: 600, size: 12, bold: true },
      ...column(60, 580, [
        "Reading papers is hard for non-",
        "native readers of English rep-",
        "resentations in text.",
        "Prior aids rewrite the original",
        "content in their own words.",
      ]),
      { text: "2 Related Work", x: 320, y: 660, size: 12, bold: true },
      ...column(320, 640, [
        "Bilingual reading interfaces have",
        "a long history in language study.",
        "They mostly target fiction and",
        "rarely support technical articles.",
      ]),
    ]
    const page2: PdfTextLine[] = [
      header,
      { text: "5. User Study", x: 60, y: 700, size: 12, bold: true },
      ...column(60, 680, [
        "Twelve participants read three",
        "papers with the system enabled.",
        "Reading speed improved for all",
        "participants in the study group.",
      ]),
      { text: "References", x: 60, y: 600, size: 12, bold: true },
      { text: "[1] A. Author. A study of reading. 2020.", x: 60, y: 580 },
      { text: "[2] B. Author. Bilingual text interfaces.", x: 60, y: 568 },
      { text: "In Proc. CHI, 2021.", x: 70, y: 556 },
    ]
    const pdf = makePdf([page1, page2], {
      title: "Sentence Aligned Reading",
      author: "Yoichi Ochiai, Jane Smith",
    })
    const document = await extractPdf(pdf)
    expect(document.metadata.title).toBe("Sentence Aligned Reading")
    expect(document.metadata.authors).toEqual(["Yoichi Ochiai", "Jane Smith"])
    const text = JSON.stringify(document.blocks)
    expect(text).not.toContain("Preprint under review")
    expect(text).toContain("non-native readers")
    const headings = document.blocks
      .filter((block) => block.kind === "heading")
      .map((block) => block.text)
    expect(headings).toEqual([
      "Abstract",
      "1 Introduction",
      "2 Related Work",
      "5. User Study",
      "References",
    ])
    const intro = document.blocks.find(
      (block) => block.kind === "paragraph" && block.text.startsWith("Reading papers"),
    )
    expect(intro).toMatchObject({
      text: "Reading papers is hard for non-native readers of English representations in text. Prior aids rewrite the original content in their own words.",
    })

    const parsed = await parseDocument(document)
    expect(parsed.sections.map((section) => [section.bucket, section.originalHeading])).toEqual([
      ["abstract", "Abstract"],
      ["results", "5. User Study"],
      ["related_work", "2 Related Work"],
      ["introduction", "1 Introduction"],
      ["references", "References"],
    ])
    expect(parsed.references.map((reference) => reference.text)).toEqual([
      "A. Author. A study of reading. 2020.",
      "B. Author. Bilingual text interfaces. In Proc. CHI, 2021.",
    ])
  })

  it("reports scanned or text-free PDFs as extraction_failed without OCR", async () => {
    const pdf = makePdf([[{ text: "1", x: 300, y: 40 }]])
    await expect(extractPdf(pdf)).rejects.toMatchObject({ code: "extraction_failed" })
    await expect(extractPdf(new TextEncoder().encode("%PDF-1.4 garbage"))).rejects.toBeInstanceOf(
      PaperReaderOperationError,
    )
  })
})

describe("dehyphenateWraps", () => {
  it("removes wrap hyphens but keeps real compounds", async () => {
    const { dehyphenateWraps } = await import("../src/host/extract/normalize")
    expect(dehyphenateWraps("rep-\nresentation")).toBe("representation")
    expect(dehyphenateWraps("non-\nnative")).toBe("non-native")
    expect(dehyphenateWraps("English-\nto-German")).toBe("English-to-German")
    expect(dehyphenateWraps("point-\nwise")).toBe("point-wise")
    expect(dehyphenateWraps("x-\nY")).toBe("x- Y")
  })
})

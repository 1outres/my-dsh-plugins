import { describe, expect, it } from "vitest"
import { parseDocument } from "../src/host/parse/document"
import { isAffiliationText, isBoilerplate, isDroppedHeading } from "../src/host/parse/front-matter"

describe("front matter", () => {
  it("recognises publishing boilerplate but not body text", () => {
    expect(isBoilerplate("HotNets ’26, November 16-17, 2026, Salt Lake City, UT, USA")).toBe(true)
    expect(
      isBoilerplate("Permission to make digital or hard copies of all or part of this work …"),
    ).toBe(true)
    expect(isBoilerplate("ACM Reference Format: Wonsup Yoon and Daehyeok Kim. 2026.")).toBe(true)
    expect(isBoilerplate("© 2026 Copyright held by the owner/author(s).")).toBe(true)
    expect(isBoilerplate("∗")).toBe(true)
    expect(isBoilerplate("alice@example.edu")).toBe(true)
    expect(isBoilerplate("We evaluated the prototype at the 2026 workshop deadline.")).toBe(false)
    expect(isBoilerplate("Modern NICs have evolved into shared, multi-tenant computers.")).toBe(
      false,
    )
  })

  it("tells affiliations from prose", () => {
    expect(isAffiliationText("Hanyang University Seoul, Republic of Korea")).toBe(true)
    expect(isAffiliationText("The University of Texas at Austin Austin, Texas, USA")).toBe(true)
    expect(
      isAffiliationText("We study how a university cluster shares one NIC across many tenants."),
    ).toBe(true)
    expect(isAffiliationText("Modern NICs have evolved into shared computers.")).toBe(false)
  })

  it("drops metadata sections", () => {
    for (const heading of [
      "CCS Concepts",
      "Keywords",
      "Index Terms",
      "Acknowledgments",
      "ACM Reference Format",
    ]) {
      expect(isDroppedHeading(heading)).toBe(true)
    }
    expect(isDroppedHeading("4 Keyword Spotting Model")).toBe(false)
    expect(isDroppedHeading("Introduction")).toBe(false)
  })

  it("removes authors, affiliations and metadata around the abstract", async () => {
    const parsed = await parseDocument({
      metadata: {
        title: "The NIC Needs an Operating System",
        authors: [],
        year: null,
        doi: null,
        arxivId: null,
      },
      blocks: [
        { kind: "paragraph", text: "∗" },
        { kind: "heading", text: "Wonsup Yoon" },
        { kind: "paragraph", text: "Hanyang University Seoul, Republic of Korea" },
        { kind: "heading", text: "Abstract" },
        { kind: "paragraph", text: "Modern NICs have evolved into shared computers." },
        { kind: "paragraph", text: "HotNets ’26, November 16-17, 2026, Salt Lake City, UT, USA" },
        { kind: "heading", text: "CCS Concepts" },
        { kind: "paragraph", text: "Networks → Network adapters." },
        { kind: "heading", text: "Daehyeok Kim" },
        { kind: "paragraph", text: "The University of Texas at Austin Austin, Texas, USA" },
        { kind: "heading", text: "Keywords" },
        { kind: "paragraph", text: "SmartNICs, operating systems." },
        { kind: "heading", text: "1 Introduction" },
        { kind: "paragraph", text: "The NIC is no longer a simple device." },
        { kind: "heading", text: "Acknowledgments" },
        { kind: "paragraph", text: "We thank the reviewers." },
      ],
    })
    const text = parsed.sections.flatMap((section) =>
      section.blocks.flatMap((block) => (block.kind === "sentence" ? [block.en] : [])),
    )
    expect(parsed.sections.map((section) => section.originalHeading)).toEqual([
      "Abstract",
      "1 Introduction",
    ])
    expect(text).toEqual([
      "Modern NICs have evolved into shared computers.",
      "The NIC is no longer a simple device.",
    ])
  })
})

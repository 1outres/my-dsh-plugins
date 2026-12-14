import { describe, expect, it } from "vitest"
import { bucketSections, classifyHeading, stableSectionOrder } from "../src/host/parse/sections"
import { SECTION_BUCKETS } from "../src/shared/model"

describe("classifyHeading", () => {
  it.each([
    ["Abstract", "abstract"],
    ["6 Conclusion", "conclusion"],
    ["7. Concluding Remarks", "conclusion"],
    ["5. User Study", "results"],
    ["4 Experiments", "results"],
    ["Evaluation", "results"],
    ["5.3 Ablation Study", "results"],
    ["Benchmarks", "results"],
    ["2 Related Work", "related_work"],
    ["Background", "related_work"],
    ["Prior Work", "related_work"],
    ["1. Introduction", "introduction"],
    ["3 Method", "method"],
    ["Our Approach", "method"],
    ["System Architecture", "method"],
    ["Implementation", "method"],
    ["Discussion", "discussion"],
    ["Limitations", "discussion"],
    ["Appendix A: Proofs", "appendix"],
    ["Supplementary Material", "appendix"],
    ["References", "references"],
    ["Bibliography", "references"],
    ["IV. EXPERIMENTAL RESULTS", "results"],
  ])("%s → %s", (heading, bucket) => {
    expect(classifyHeading(heading)).toBe(bucket)
  })

  it("returns undefined for unknown headings", () => {
    expect(classifyHeading("4 Why Self-Attention")).toBeUndefined()
  })
})

describe("bucketSections", () => {
  it("subsections inherit the parent bucket", async () => {
    const result = await bucketSections([
      { id: "a", originalHeading: "6 Results" },
      { id: "b", originalHeading: "6.1 Machine Translation" },
      { id: "c", originalHeading: "6.2 Model Variations" },
      { id: "d", originalHeading: "7 Conclusion" },
    ])
    expect(result).toEqual({ a: "results", b: "results", c: "results", d: "conclusion" })
  })

  it("sends only unknown top-level headings to the fallback and validates its buckets", async () => {
    const seen: unknown[] = []
    const result = await bucketSections(
      [
        { id: "a", originalHeading: "1 Introduction" },
        { id: "b", originalHeading: "2 Sliding Window Tricks" },
        { id: "c", originalHeading: "2.1 Details" },
      ],
      async (headings) => {
        seen.push(headings)
        return { b: "method" }
      },
    )
    expect(seen).toEqual([[{ id: "b", originalHeading: "2 Sliding Window Tricks" }]])
    expect(result).toEqual({ a: "introduction", b: "method", c: "method" })
  })

  it("uses positional rules when classification is unavailable and never drops a section", async () => {
    const result = await bucketSections(
      [
        { id: "a", originalHeading: "1 Introduction" },
        { id: "b", originalHeading: "2 Our Trick" },
        { id: "c", originalHeading: "3 Results" },
        { id: "d", originalHeading: "4 Lessons Learned" },
        { id: "e", originalHeading: "References" },
        { id: "f", originalHeading: "A Extra Proofs" },
      ],
      async () => {
        throw new Error("offline")
      },
    )
    expect(result).toEqual({
      a: "introduction",
      b: "method",
      c: "results",
      // No conclusion chapter: the closing discussion stands in for it.
      d: "conclusion",
      e: "references",
      f: "appendix",
    })
  })

  it("keeps unclassified front matter before the abstract at the top", async () => {
    const result = await bucketSections([
      { id: "a", originalHeading: "(untitled)" },
      { id: "b", originalHeading: "Abstract" },
      { id: "c", originalHeading: "1 Introduction" },
      { id: "d", originalHeading: "2 Our Trick" },
    ])
    expect(result).toEqual({ a: "abstract", b: "abstract", c: "introduction", d: "method" })
  })

  it("stable-sorts by Ochiai order and keeps source order inside a bucket", () => {
    const sections = [
      { bucket: "introduction" as const, sourceOrder: 0 },
      { bucket: "method" as const, sourceOrder: 1 },
      { bucket: "results" as const, sourceOrder: 2 },
      { bucket: "results" as const, sourceOrder: 3 },
      { bucket: "conclusion" as const, sourceOrder: 4 },
      { bucket: "references" as const, sourceOrder: 5 },
      { bucket: "abstract" as const, sourceOrder: 6 },
    ]
    const sorted = stableSectionOrder(sections)
    expect(sorted.map((section) => section.sourceOrder)).toEqual([6, 4, 2, 3, 0, 1, 5])
    expect(SECTION_BUCKETS[0]).toBe("abstract")
  })
})

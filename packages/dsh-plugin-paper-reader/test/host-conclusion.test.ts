import { afterEach, describe, expect, it } from "vitest"
import { fixMissingConclusions } from "../src/host/conclusion-fix"
import { bucketSections, classifyHeading } from "../src/host/parse/sections"
import { FakeClock, makeRecord, makeSection, openStore, sentence, tempDir } from "./host-support"

describe("conclusion chapters", () => {
  it("reads closing headings as the conclusion", () => {
    for (const heading of [
      "8 Future Directions",
      "Outlook",
      "Final Remarks",
      "Conclusion and Future Work",
    ]) {
      expect(classifyHeading(heading)).toBe("conclusion")
    }
    expect(classifyHeading("6 Discussion")).toBe("discussion")
  })

  it("takes a closing discussion as the conclusion when there is none", async () => {
    const buckets = await bucketSections([
      { id: "a", originalHeading: "1 Introduction" },
      { id: "b", originalHeading: "5 Evaluation" },
      { id: "c", originalHeading: "6 Discussion" },
      { id: "d", originalHeading: "References" },
    ])
    expect(buckets).toMatchObject({ c: "conclusion", d: "references" })
    const withConclusion = await bucketSections([
      { id: "c", originalHeading: "6 Discussion" },
      { id: "e", originalHeading: "7 Conclusion" },
    ])
    expect(withConclusion).toMatchObject({ c: "discussion", e: "conclusion" })
  })
})

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

describe("fixMissingConclusions", () => {
  it("files a stored paper's closing discussion chapter as its conclusion, keeping translations", async () => {
    const dir = await tempDir()
    cleanups.push(dir.cleanup)
    const store = await openStore(dir.path, new FakeClock())
    await store.create(
      makeRecord({
        id: "p1",
        sections: [
          makeSection("s1", "abstract", "Abstract", 0, [sentence("a", "Abs.", "要旨。")]),
          makeSection("s2", "introduction", "1 Introduction", 1, [sentence("b", "Intro.", "序。")]),
          makeSection("s3", "discussion", "8 Future Directions", 2, [
            sentence("c", "We conclude.", "結ぶ。"),
          ]),
          makeSection("s4", "discussion", "8.1 Memory", 3, [sentence("d", "More.", "さらに。")]),
          makeSection("s5", "references", "References", 4, []),
        ],
      }),
    )
    expect(await fixMissingConclusions(store)).toBe(1)
    const sections = store.get("p1")?.sections ?? []
    expect(sections.map((s) => `${s.bucket}:${s.originalHeading}`)).toEqual([
      "abstract:Abstract",
      "conclusion:8 Future Directions",
      "conclusion:8.1 Memory",
      "introduction:1 Introduction",
      "references:References",
    ])
    expect(sections[1]?.blocks[0]).toMatchObject({ ja: "結ぶ。" })
    expect(await fixMissingConclusions(store)).toBe(0)
  })
})

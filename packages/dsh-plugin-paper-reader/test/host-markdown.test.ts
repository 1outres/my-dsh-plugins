import { describe, expect, it } from "vitest"
import { renderMarkdown } from "../src/host/markdown"
import { makeRecord, makeSection, sentence } from "./host-support"

describe("renderMarkdown", () => {
  const record = makeRecord({
    sections: [
      makeSection("sec000002", "results", "5. User Study", 1, [
        sentence("s000003", "Participants read faster.", "参加者はより速く読んだ。"),
        sentence("s000004", "Errors fell.", null),
        { kind: "equation", id: "e000001", text: "a = b + c", format: "text" },
        { kind: "code", id: "c000001", text: "print(1)", language: "python" },
      ]),
      makeSection("sec000001", "abstract", "Abstract", 0, [
        sentence("s000001", "We study reading.", "我々は読解を研究する。"),
      ]),
      makeSection("sec000003", "references", "References", 2, [], ["r000001"]),
    ],
    references: [
      { id: "r000001", label: "[1]", text: "A. Author. Title. 2020.", doi: null, url: null },
    ],
  })
  const memoRecord = {
    ...record,
    memo: {
      ...record.memo,
      q1: { text: "ユーザーが書いた\n二行の回答", referenceIds: [] },
      q6: { text: "", referenceIds: ["r000001"] },
    },
  }
  const markdown = renderMarkdown(memoRecord, Date.UTC(2024, 0, 2))

  it("writes JSON-quoted metadata front matter", () => {
    expect(markdown.startsWith("---\npaperReaderVersion: 1\n")).toBe(true)
    expect(markdown).toContain('title: "Sentence Aligned Reading"')
    expect(markdown).toContain('authors: ["Yoichi Ochiai","Jane Smith"]')
    expect(markdown).toContain('exportedAt: "2024-01-02T00:00:00.000Z"')
  })

  it("writes the six memo answers verbatim with placeholders and selected references", () => {
    expect(markdown).toContain("### 1. どんなもの？\n\nユーザーが書いた\n二行の回答")
    expect(markdown).toContain("### 2. 先行研究と比べてどこがすごい？\n\n（未記入）")
    expect(markdown).toContain("#### 選択した参考文献（原文）\n\n- [1] A. Author. Title. 2020.")
  })

  it("orders sections by Ochiai bucket with original headings and alternating sentences", () => {
    const abstractAt = markdown.indexOf("## 概要（原文: Abstract）")
    const resultsAt = markdown.indexOf("## 実験（原文: 5. User Study）")
    const referencesAt = markdown.indexOf("## 参考文献（原文: References）")
    expect(abstractAt).toBeGreaterThan(markdown.indexOf("## 読書メモ"))
    expect(resultsAt).toBeGreaterThan(abstractAt)
    expect(referencesAt).toBeGreaterThan(resultsAt)
    expect(markdown).toContain(
      "Participants read faster.\n\n参加者はより速く読んだ。\n\nErrors fell.",
    )
    expect(markdown).toContain("Errors fell.\n\n<!-- translation pending: s000004 -->")
    expect(markdown).toContain("```text\na = b + c\n```")
    expect(markdown).toContain("```python\nprint(1)\n```")
    expect(markdown).toContain("[1] A. Author. Title. 2020.\n")
    expect(markdown.endsWith("\n")).toBe(true)
    expect(markdown).not.toContain("\r")
  })
})

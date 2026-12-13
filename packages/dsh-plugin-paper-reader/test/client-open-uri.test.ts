import { describe, expect, it } from "vitest"
import {
  openPaperIdFromToolResult,
  parsePaperReaderOpenUri,
  toolResultText,
} from "../src/client/open-uri"
import type { ToolResultBlock } from "../src/client/types"
import { paperReaderOpenUri } from "../src/shared/tool"

function result(text: string, isError = false): ToolResultBlock {
  return { kind: "tool-result", content: [{ type: "text", text }], isError }
}

describe("paper-reader opener URI", () => {
  it("round-trips ids built by the frozen constructor", () => {
    for (const id of ["0f8e-uuid", "with space/and?query#hash", "日本語"]) {
      expect(parsePaperReaderOpenUri(paperReaderOpenUri(id))).toBe(id)
    }
  })

  it("accepts only the exact prefix", () => {
    expect(parsePaperReaderOpenUri("paper-reader://open/abc")).toBe("abc")
    expect(parsePaperReaderOpenUri("Paper-Reader://open/abc")).toBeNull()
    expect(parsePaperReaderOpenUri("paper-reader://close/abc")).toBeNull()
    expect(parsePaperReaderOpenUri("https://paper-reader/open/abc")).toBeNull()
    expect(parsePaperReaderOpenUri(" paper-reader://open/abc")).toBeNull()
    expect(parsePaperReaderOpenUri("javascript:paper-reader://open/abc")).toBeNull()
  })

  it("rejects empty, blank, query, fragment, and malformed encodings", () => {
    expect(parsePaperReaderOpenUri("paper-reader://open/")).toBeNull()
    expect(parsePaperReaderOpenUri("paper-reader://open/%20%20")).toBeNull()
    expect(parsePaperReaderOpenUri("paper-reader://open/abc?x=1")).toBeNull()
    expect(parsePaperReaderOpenUri("paper-reader://open/abc#x")).toBeNull()
    expect(parsePaperReaderOpenUri("paper-reader://open/%E0%A4%A")).toBeNull()
    expect(parsePaperReaderOpenUri("paper-reader://open/a b")).toBeNull()
  })

  it("recovers the opener from durable result text", () => {
    const text = [
      'Opened "Sentence Aligned Reading" in Paper reader.',
      "Paper id: p-1",
      "Open: paper-reader://open/p-1",
      "Use the Open paper link in this tool result.",
    ].join("\n")
    expect(openPaperIdFromToolResult(result(text))).toBe("p-1")
    expect(toolResultText(result(text))).toBe(text)
  })

  it("ignores error results, non-text blocks, and results without an opener", () => {
    expect(openPaperIdFromToolResult(result("Open: paper-reader://open/p-1", true))).toBeNull()
    expect(
      openPaperIdFromToolResult({
        kind: "tool-result",
        content: [{ type: "image" }],
        isError: false,
      }),
    ).toBeNull()
    expect(openPaperIdFromToolResult(result("Found 2 paper candidates."))).toBeNull()
    expect(openPaperIdFromToolResult(result("Open: paper-reader://open/%E0%A4%A"))).toBeNull()
  })
})

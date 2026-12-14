import { PAPER_READER_OPEN_SCHEME } from "../shared/remote"
import type { ToolResultBlock } from "./types"

export function parsePaperReaderOpenUri(value: string): string | null {
  if (!value.startsWith(PAPER_READER_OPEN_SCHEME)) return null
  const encoded = value.slice(PAPER_READER_OPEN_SCHEME.length)
  if (encoded.length === 0 || /[?#\s]/.test(encoded)) return null
  try {
    const paperId = decodeURIComponent(encoded)
    return paperId.trim().length > 0 ? paperId : null
  } catch {
    return null
  }
}

/** Recover only exact opener URIs from durable text blocks, never metadata or markup. */
export function openPaperIdFromToolResult(block: ToolResultBlock): string | null {
  if (block.isError) return null
  for (const content of block.content) {
    if (content.type !== "text" || !("text" in content) || typeof content.text !== "string") {
      continue
    }
    const matches = content.text.match(/paper-reader:\/\/open\/[^\s]+/g) ?? []
    for (const match of matches) {
      const paperId = parsePaperReaderOpenUri(match)
      if (paperId !== null) return paperId
    }
  }
  return null
}

export function toolResultText(block: ToolResultBlock): string {
  return block.content
    .filter(
      (content): content is { readonly type: "text"; readonly text: string } =>
        content.type === "text" && "text" in content && typeof content.text === "string",
    )
    .map((content) => content.text)
    .join("\n")
}

import { cleanInline } from "../extract/normalize"
import type { SourceBlock } from "./document"

type ReferenceBlock = {
  -readonly [Key in keyof Extract<SourceBlock, { kind: "reference" }>]: Extract<
    SourceBlock,
    { kind: "reference" }
  >[Key]
}
const STRONG_LABEL = /^\s*(\[(?:\d+|[A-Z]{2,}[A-Z0-9+]*\d*)\]|\d+\.)\s+/u
const DOI = /\b10\.\d{4,9}\/[^\s,;]+/iu
const URL = /https?:\/\/[^\s>]+/iu

const CAPTION_START = /^\s*(?:Figure|Fig\.|Table)\s*[A-Z]?\d+\s*[:.]/u
const SHORT_LABEL_TEXT = 40

/**
 * Split matter that follows the bibliography in a PDF (appendix figure pages without their own
 * heading) from the reference entries. The split needs a figure/table caption after the last
 * labelled entry; short figure-label lines directly before that caption move with it.
 */
export function splitTrailingMatter(blocks: readonly SourceBlock[]): {
  readonly references: SourceBlock[]
  readonly trailing: SourceBlock[]
} {
  let lastLabelled = -1
  for (const [index, block] of blocks.entries()) {
    if (block.kind === "reference" || (block.kind === "paragraph" && STRONG_LABEL.test(block.text)))
      lastLabelled = index
  }
  if (lastLabelled < 0) return { references: [...blocks], trailing: [] }
  const caption = blocks.findIndex(
    (block, index) =>
      index > lastLabelled &&
      ((block.kind === "paragraph" &&
        (block.role === "caption" || CAPTION_START.test(block.text))) ||
        block.kind === "equation"),
  )
  if (caption < 0) return { references: [...blocks], trailing: [] }
  let start = caption
  while (
    start - 1 > lastLabelled &&
    blocks[start - 1]?.kind === "paragraph" &&
    (blocks[start - 1] as { text: string }).text.trim().length <= SHORT_LABEL_TEXT
  ) {
    start--
  }
  return { references: blocks.slice(0, start), trailing: blocks.slice(start) }
}

export function parseReferenceBlocks(blocks: readonly SourceBlock[]): SourceBlock[] {
  const references: ReferenceBlock[] = []
  let current: ReferenceBlock | undefined
  for (const block of blocks) {
    if (block.kind === "reference") {
      references.push({ ...block, text: block.text.trim() })
      current = undefined
      continue
    }
    if (block.kind !== "paragraph") continue
    for (const rawLine of block.text.split(
      /\n(?=\s*(?:\[(?:\d+|[A-Z]{2,}[A-Z0-9+]*\d*)\]|\d+\.)\s+)/u,
    )) {
      const line = cleanInline(rawLine)
      const match = STRONG_LABEL.exec(line)
      if (match?.[1] !== undefined) {
        current = referenceFrom(line.slice(match[0].length), match[1])
        references.push(current)
      } else if (current !== undefined && line !== "") {
        current.text = cleanInline(`${current.text} ${line}`)
      } else if (line !== "") {
        current = referenceFrom(line, null)
        references.push(current)
      }
    }
  }
  return references
}

function referenceFrom(text: string, label: string | null): ReferenceBlock {
  const doi = DOI.exec(text)?.[0]?.replace(/[.)]+$/u, "") ?? null
  const url = URL.exec(text)?.[0]?.replace(/[.)]+$/u, "") ?? null
  return { kind: "reference", text, label, doi, url }
}

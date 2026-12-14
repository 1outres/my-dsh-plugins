import type { PaperReaderRecord, PaperSection, SectionBucket } from "../../shared/model"
import { cleanInline } from "../extract/normalize"
import { blocksFromText } from "./blocks"
import { dropFrontMatter } from "./front-matter"
import { parseReferenceBlocks, splitTrailingMatter } from "./references"
import {
  bucketSections,
  classifyHeading,
  type HeadingForClassification,
  stableSectionOrder,
} from "./sections"

export interface DocumentMetadata {
  readonly title: string | null
  readonly authors: readonly string[]
  readonly year: number | null
  readonly doi: string | null
  readonly arxivId: string | null
}

export type SourceBlock =
  | { readonly kind: "heading"; readonly text: string; readonly level?: number }
  | { readonly kind: "paragraph"; readonly text: string; readonly role?: "body" | "caption" }
  | {
      readonly kind: "equation"
      readonly text: string
      readonly format: "latex" | "text"
    }
  | { readonly kind: "code"; readonly text: string; readonly language?: string | null }
  | {
      readonly kind: "reference"
      readonly text: string
      readonly label?: string | null
      readonly doi?: string | null
      readonly url?: string | null
    }

export interface SourceDocument {
  readonly metadata: DocumentMetadata
  readonly blocks: readonly SourceBlock[]
  /** Figure and table images found in the source, matched to their captions by label. */
  readonly figures?: readonly SourceFigure[]
  /** Figure images of an HTML source still to download: absolute URLs with their caption label. */
  readonly figureRefs?: readonly { readonly label: string; readonly url: string }[]
}

/** A figure or table image of the source; `label` ("Figure 3", "Table 1") matches its caption. */
export interface SourceFigure {
  readonly label: string
  readonly kind: "figure" | "table"
  readonly data: Uint8Array
  readonly mime: "image/png" | "image/jpeg" | "image/gif" | "image/svg+xml" | "image/webp"
  readonly width: number | null
  readonly height: number | null
}

export type ClassificationFallback = (
  headings: readonly HeadingForClassification[],
) => Promise<Readonly<Record<string, SectionBucket>>>

export interface ParsedDocument {
  /** Sections already stable-sorted into SECTION_BUCKETS (Ochiai) order. */
  readonly sections: readonly PaperSection[]
  readonly references: PaperReaderRecord["references"]
  readonly title: string
  readonly authors: readonly string[]
  readonly year: number | null
  readonly doi: string | null
  readonly arxivId: string | null
}

/** Text used for a leading untitled section (front matter before the first heading). */
export const UNTITLED_SECTION_HEADING = "(untitled)"

const pad = (value: number): string => String(value).padStart(6, "0")

/** Turn extracted blocks into sentence-split, bucketed, Ochiai-ordered sections. */
export async function parseDocument(
  document: SourceDocument,
  classify?: ClassificationFallback,
): Promise<ParsedDocument> {
  interface SourceSection {
    heading: string
    level: number | undefined
    blocks: SourceBlock[]
  }
  const title = cleanInline(document.metadata.title ?? "")
  const sourceSections: SourceSection[] = []
  let current: SourceSection = { heading: UNTITLED_SECTION_HEADING, level: undefined, blocks: [] }
  for (const block of document.blocks) {
    if (block.kind === "heading") {
      const heading = cleanInline(block.text)
      const isTitle =
        title !== "" &&
        heading.toLowerCase() === title.toLowerCase() &&
        sourceSections.length === 0 &&
        current.heading === UNTITLED_SECTION_HEADING
      if (isTitle || heading === "") continue
      if (current.blocks.length > 0 || current.heading !== UNTITLED_SECTION_HEADING) {
        sourceSections.push(current)
      }
      current = { heading, level: block.level, blocks: [] }
    } else {
      current.blocks.push(block)
    }
  }
  if (current.blocks.length > 0 || sourceSections.length === 0) sourceSections.push(current)
  // Author names, affiliations, venue lines, keywords and the like are not the paper's content.
  const kept = dropFrontMatter<SourceBlock, SourceSection>(sourceSections, (block) =>
    block.kind === "paragraph" ? block.text : null,
  )
  sourceSections.splice(0, sourceSections.length, ...kept)
  if (sourceSections.length === 0) {
    sourceSections.push({ heading: UNTITLED_SECTION_HEADING, level: undefined, blocks: [] })
  }
  // Appendix figure pages printed after the bibliography have no heading of their own in a PDF.
  let referencesAt = -1
  for (const [index, section] of sourceSections.entries()) {
    if (classifyHeading(section.heading) === "references") referencesAt = index
  }
  const bibliography = sourceSections[referencesAt]
  if (bibliography !== undefined) {
    const { references, trailing } = splitTrailingMatter(bibliography.blocks)
    if (trailing.length > 0) {
      bibliography.blocks = references
      sourceSections.splice(referencesAt + 1, 0, {
        heading: UNTITLED_SECTION_HEADING,
        level: bibliography.level,
        blocks: trailing,
      })
    }
  }

  const sectionId = (index: number): string => `sec${pad(index + 1)}`
  const assignments = await bucketSections(
    sourceSections.map((section, index) => ({
      id: sectionId(index),
      originalHeading: section.heading,
      ...(section.level === undefined ? {} : { level: section.level }),
    })),
    classify,
  )
  let sentenceNumber = 0
  let equationNumber = 0
  let codeNumber = 0
  let referenceNumber = 0
  const references: PaperReaderRecord["references"][number][] = []
  const sections: PaperSection[] = sourceSections.map((source, sourceOrder) => {
    const id = sectionId(sourceOrder)
    const bucket = assignments[id] ?? "method"
    const referenceIds: string[] = []
    const rawBlocks = bucket === "references" ? parseReferenceBlocks(source.blocks) : source.blocks
    const blocks = rawBlocks.flatMap((block) => {
      if (block.kind === "reference") {
        const reference = {
          id: `r${pad(++referenceNumber)}`,
          label: block.label ?? null,
          text: block.text,
          doi: block.doi ?? null,
          url: block.url ?? null,
        }
        references.push(reference)
        referenceIds.push(reference.id)
        return []
      }
      if (block.kind === "equation") {
        return [
          {
            kind: "equation" as const,
            id: `e${pad(++equationNumber)}`,
            text: block.text,
            format: block.format,
          },
        ]
      }
      if (block.kind === "code") {
        return [
          {
            kind: "code" as const,
            id: `c${pad(++codeNumber)}`,
            text: block.text,
            language: block.language ?? null,
          },
        ]
      }
      if (block.kind === "heading") return []
      return blocksFromText(block.text, block.role ?? "body", (kind) =>
        kind === "sentence"
          ? `s${pad(++sentenceNumber)}`
          : kind === "equation"
            ? `e${pad(++equationNumber)}`
            : `c${pad(++codeNumber)}`,
      )
    })
    return { id, bucket, originalHeading: source.heading, sourceOrder, blocks, referenceIds }
  })
  return {
    sections: stableSectionOrder(sections),
    references,
    title: title || "Untitled paper",
    authors: document.metadata.authors.map(cleanInline).filter(Boolean),
    year: document.metadata.year,
    doi: document.metadata.doi,
    arxivId: document.metadata.arxivId,
  }
}

import { defineTool, type ToolDefinition, type ValueSchemaSpec } from "@deepseek-ai/dsh-tools"
import type { PaperCandidate, PaperReaderRecord, PaperSection } from "../shared/model"
import {
  PAPER_READER_TOOL,
  PAPER_READER_TOOL_DESCRIPTION,
  PAPER_READER_TOOL_PARAMETERS,
  type PaperReaderToolResult,
  paperReaderOpenUri,
} from "../shared/tool"
import { fail, PaperReaderOperationError, safeMessage } from "./errors"
import { BUCKET_LABELS_JA } from "./markdown"
import { absolutePdfPath } from "./paths"
import { type PaperReaderService, SEARCH_LIMIT_MAX, SEARCH_QUERY_MAX } from "./service"

export const LIST_LIMIT = 20

const outputSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    text: { type: "string", required: true },
    openUri: { type: "string" },
  },
} satisfies ValueSchemaSpec

export interface PaperReaderToolArgs {
  readonly action: "open" | "search" | "list" | "status" | "export" | "read_section"
  readonly path?: string
  readonly url?: string
  readonly query?: string
  readonly limit?: number
  readonly paperId?: string
  readonly section?: string
}

/** Records which Session used a paper, so the panel can consult that Session about it. */
export interface ToolConsultPort {
  /** `replace`: the Session opened the paper, so it becomes the consultation Session. */
  remember(paperId: string, sessionId: string, replace: boolean): Promise<void>
}

/** Longest read_section answer; a longer section is cut with a note. */
export const SECTION_TEXT_LIMIT = 40_000

/** Find a section by id, bucket, or words of its original heading. */
export function findSection(record: PaperReaderRecord, query: string): PaperSection | undefined {
  const wanted = query.trim().toLowerCase()
  return (
    record.sections.find((section) => section.id.toLowerCase() === wanted) ??
    record.sections.find((section) => section.bucket === wanted) ??
    record.sections.find((section) => section.originalHeading.toLowerCase().includes(wanted)) ??
    record.sections.find((section) => BUCKET_LABELS_JA[section.bucket] === query.trim())
  )
}

/** The section verbatim: each English sentence with its translation; equations and code as-is. */
export function sectionText(record: PaperReaderRecord, section: PaperSection): string {
  const byId = new Map(record.references.map((reference) => [reference.id, reference]))
  const lines = [
    `Paper: ${record.summary.title}`,
    `Section: ${BUCKET_LABELS_JA[section.bucket]} (original heading: ${section.originalHeading}; id ${section.id})`,
    "",
  ]
  for (const block of section.blocks) {
    if (block.kind === "sentence") {
      lines.push(`EN: ${block.en}`, `JA: ${block.ja ?? "(not translated yet)"}`, "")
    } else if (block.kind === "figure") {
      lines.push(`[${block.label}: image shown in the Paper reader]`, "")
    } else {
      lines.push(`[${block.kind}] ${block.text}`, "")
    }
  }
  for (const id of section.referenceIds) {
    const reference = byId.get(id)
    if (reference !== undefined) lines.push(`${reference.label ?? ""} ${reference.text}`.trim())
  }
  const text = lines.join("\n").trim()
  return text.length <= SECTION_TEXT_LIMIT
    ? text
    : `${text.slice(0, SECTION_TEXT_LIMIT)}\n[cut: the section continues]`
}

function sectionList(record: PaperReaderRecord): string {
  return record.sections
    .map((section) => `- ${section.id}: ${section.bucket} (${section.originalHeading})`)
    .join("\n")
}

type ToolService = Pick<
  PaperReaderService,
  "open" | "search" | "record" | "library" | "exportMarkdown"
>

function nonblank(value: string | undefined): value is string {
  return typeof value === "string" && value.trim() !== ""
}

function openText(record: PaperReaderRecord): PaperReaderToolResult {
  const uri = paperReaderOpenUri(record.summary.id)
  const { completed, total } = record.translation
  return {
    text: [
      `Opened "${record.summary.title}" in Paper reader.`,
      `Paper id: ${record.summary.id}`,
      `Translation: ${completed}/${total} sentences; extraction is complete and remaining batches continue in the background.`,
      `Open: ${uri}`,
      "Use the Open paper link in this tool result. Do not summarize or paraphrase the paper in chat.",
    ].join("\n"),
    openUri: uri,
  }
}

function candidateText(candidates: readonly PaperCandidate[]): string {
  if (candidates.length === 0) {
    return "Found no paper candidates. Ask the user for different keywords, a local PDF path, or a paper URL."
  }
  const rows = candidates.map((candidate, index) =>
    [
      `${index + 1}. ${candidate.title} (${candidate.year ?? "undated"}) — ${
        candidate.authors.length > 0 ? candidate.authors.join(", ") : "authors unavailable"
      }`,
      `   Venue: ${candidate.venue ?? "unavailable"}`,
      `   DOI: ${candidate.doi ?? "none"}`,
      `   URL: ${candidate.url}`,
    ].join("\n"),
  )
  return [
    `Found ${candidates.length} paper candidates. Ask the user to choose; do not choose for them.`,
    "",
    ...rows,
    'Open the user\'s choice with paper_reader action="open" and its URL.',
  ].join("\n")
}

function listText(records: readonly PaperReaderRecord[]): string {
  if (records.length === 0) return "The Paper reader library is empty."
  const rows = records.slice(0, LIST_LIMIT).map((record, index) => {
    const parts = [
      `${index + 1}. ${record.summary.title}`,
      `   Paper id: ${record.summary.id}`,
      `   Year: ${record.summary.year ?? "undated"}`,
      `   Translation: ${record.translation.completed}/${record.translation.total}`,
    ]
    if (record.summary.markdownPath !== null)
      parts.push(`   Markdown: ${record.summary.markdownPath}`)
    return parts.join("\n")
  })
  return [
    `Paper reader library (${Math.min(records.length, LIST_LIMIT)} most recent):`,
    ...rows,
  ].join("\n")
}

function statusText(record: PaperReaderRecord): string {
  const progress = record.translation
  const model =
    progress.provider === null || progress.model === null
      ? "not resolved yet"
      : `${progress.provider}/${progress.model}`
  return [
    `Title: ${record.summary.title}`,
    `Paper id: ${record.summary.id}`,
    `Translation state: ${progress.status}`,
    `Translated: ${progress.completed}/${progress.total} sentences`,
    `Attempt: ${progress.attempt}`,
    `Model: ${model}`,
    `Error: ${progress.error === null ? "none" : safeMessage(progress.error, 300)}`,
  ].join("\n")
}

/** Validate action-specific arguments beyond the JSON schema (DESIGN.md §4.1). */
export function validateToolArgs(args: PaperReaderToolArgs): void {
  switch (args.action) {
    case "open": {
      const hasPath = args.path !== undefined
      const hasUrl = args.url !== undefined
      if (hasPath === hasUrl) fail("invalid_input", "Open needs exactly one of path or url.")
      if (hasPath && !absolutePdfPath(args.path ?? "")) {
        fail("invalid_input", "path must be an absolute local path that ends in .pdf.")
      }
      if (hasUrl && !/^https?:\/\//iu.test(args.url ?? "")) {
        fail("invalid_input", "url must be an HTTP(S) URL.")
      }
      return
    }
    case "search":
      if (!nonblank(args.query)) fail("invalid_input", "Search needs a nonblank query.")
      if (args.query.length > SEARCH_QUERY_MAX) {
        fail("invalid_input", `query must be at most ${SEARCH_QUERY_MAX} characters.`)
      }
      if (
        args.limit !== undefined &&
        (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > SEARCH_LIMIT_MAX)
      ) {
        fail("invalid_input", `limit must be an integer from 1 through ${SEARCH_LIMIT_MAX}.`)
      }
      return
    case "status":
    case "export":
      if (!nonblank(args.paperId)) fail("invalid_input", `${args.action} needs a paperId.`)
      return
    case "read_section":
      if (!nonblank(args.paperId)) fail("invalid_input", "read_section needs a paperId.")
      if (!nonblank(args.section)) fail("invalid_input", "read_section needs a section.")
      return
    case "list":
      return
  }
}

/** Execute one tool action; returns bounded metadata text only, never paper body or memo. */
export async function runPaperReaderTool(
  service: ToolService,
  args: PaperReaderToolArgs,
): Promise<PaperReaderToolResult> {
  try {
    validateToolArgs(args)
    switch (args.action) {
      case "open": {
        const result = await service.open(
          args.path !== undefined
            ? { kind: "path", path: args.path }
            : { kind: "url", url: args.url ?? "" },
        )
        return openText(result.record)
      }
      case "search":
        return { text: candidateText(await service.search(args.query ?? "", args.limit ?? 5)) }
      case "list":
        return {
          text: listText(
            service.library().papers.flatMap((summary) => {
              try {
                return [service.record(summary.id)]
              } catch {
                return []
              }
            }),
          ),
        }
      case "status":
        return { text: statusText(service.record(args.paperId ?? "")) }
      case "export": {
        const record = service.record(args.paperId ?? "")
        const exported = await service.exportMarkdown(record.summary.id)
        return { text: `Saved "${record.summary.title}" to ${exported.path}.` }
      }
      case "read_section": {
        const record = service.record(args.paperId ?? "")
        const section = findSection(record, args.section ?? "")
        if (section === undefined) {
          fail(
            "section_not_found",
            `No section matches "${args.section}". Sections:\n${sectionList(record)}`,
          )
        }
        return { text: sectionText(record, section) }
      }
    }
  } catch (error) {
    if (error instanceof PaperReaderOperationError) throw new Error(error.message)
    throw new Error(safeMessage(error instanceof Error ? error.message : String(error)))
  }
}

/** The `paper_reader` agent tool. */
export function createPaperReaderTool(
  service: ToolService,
  consult?: ToolConsultPort,
): ToolDefinition {
  return defineTool({
    name: PAPER_READER_TOOL,
    description: PAPER_READER_TOOL_DESCRIPTION,
    parameters: PAPER_READER_TOOL_PARAMETERS,
    output: {
      schema: outputSchema,
      render: (_args, value) => [{ type: "text", text: value.text }],
    },
    execute: async (args, exec) => {
      const typed = args as PaperReaderToolArgs
      const result = await runPaperReaderTool(service, typed)
      const sessionId = exec?.agent?.id
      const paperId =
        result.openUri !== undefined
          ? decodeURIComponent(result.openUri.slice(result.openUri.lastIndexOf("/") + 1))
          : typed.paperId
      if (consult !== undefined && typeof sessionId === "string" && nonblank(paperId)) {
        await consult.remember(paperId, sessionId, typed.action === "open").catch(() => undefined)
      }
      return result.openUri === undefined
        ? { text: result.text }
        : { text: result.text, openUri: result.openUri }
    },
    presentCall: (args) => ({
      card: "generic",
      title: `Paper reader: ${args.action}`,
      kind: "other",
    }),
    presentResult: (_args, result) => ({
      card: "generic",
      title: result.isError ? "Paper reader failed" : "Paper reader",
      content: result.content,
    }),
  })
}

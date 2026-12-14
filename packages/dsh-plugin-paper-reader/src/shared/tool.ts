import { PAPER_READER_OPEN_SCHEME } from "./remote"

export const PAPER_READER_TOOL = "paper_reader"
export const PAPER_READER_TOOL_ACTIONS = [
  "open",
  "search",
  "list",
  "status",
  "export",
  "read_section",
] as const
export type PaperReaderToolAction = (typeof PAPER_READER_TOOL_ACTIONS)[number]

/** defineTool parameter vocabulary used by @deepseek-ai/dsh-tools. */
export const PAPER_READER_TOOL_PARAMETERS = {
  action: {
    type: "string",
    required: true,
    enum: PAPER_READER_TOOL_ACTIONS,
    description:
      "Open a paper, find candidates, list the library, read progress, export Markdown, or read one section to answer the user's question about it.",
  },
  path: {
    type: "string",
    description: "Absolute local PDF path. Required by open unless url is supplied.",
  },
  url: {
    type: "string",
    description:
      "HTTP(S) arXiv, DOI, publisher, or candidate URL. Required by open unless path is supplied.",
  },
  query: {
    type: "string",
    description:
      "Paper keywords for search. The tool returns metadata only, never generated abstracts.",
  },
  limit: {
    type: "integer",
    description: "Maximum search candidates, from 1 through 8; defaults to 5.",
  },
  paperId: {
    type: "string",
    description: "Opaque library paper id used by status, export and read_section.",
  },
  section: {
    type: "string",
    description:
      "For read_section: a section id, a bucket (abstract, conclusion, results, related_work, introduction, method, discussion, appendix, references), or words of the original heading.",
  },
} as const

export const PAPER_READER_TOOL_DESCRIPTION = `Open academic papers in the Paper reader panel or find papers to open.

The panel extracts the full text and translates English to Japanese one sentence at a time in the Ochiai reading order. It never asks you to summarize or paraphrase the paper. Do not put paper body text, a summary, a paraphrase, or memo answers in chat.

Use search for keywords, then let the user choose one of the returned exact URLs and call open with it. Use open for a local PDF path or an arXiv, DOI, or publisher URL. Open returns a ${PAPER_READER_OPEN_SCHEME}<paper-id> link rendered by the Paper reader tool view; tell the user to use that link. Use status for translation progress only. Memo answers are user-authored and are not available through this tool.

When the user consults you about a passage from the Paper reader (a message naming the paper id), answer the question. Use read_section when you need the surrounding text: it returns the section's English sentences with their Japanese translations.`

export interface PaperReaderToolResult {
  readonly text: string
  readonly openUri?: string
}

export function paperReaderOpenUri(paperId: string): string {
  return `${PAPER_READER_OPEN_SCHEME}${encodeURIComponent(paperId)}`
}

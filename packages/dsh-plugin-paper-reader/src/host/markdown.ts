import {
  MEMO_QUESTION_IDS,
  MEMO_QUESTIONS_JA,
  type PaperBlock,
  type PaperReaderRecord,
  type PaperReference,
  type PaperSection,
  type SectionBucket,
} from "../shared/model"
import { stableSectionOrder } from "./parse/sections"

/** Japanese bucket labels used in exported section titles. */
export const BUCKET_LABELS_JA: Readonly<Record<SectionBucket, string>> = {
  abstract: "概要",
  conclusion: "結論",
  results: "実験",
  related_work: "関連研究",
  introduction: "序論",
  method: "手法",
  discussion: "考察",
  appendix: "付録",
  references: "参考文献",
}

const UNANSWERED = "（未記入）"

function sourceText(record: PaperReaderRecord): string {
  const source = record.summary.source
  if (source.kind === "pdf-path") return source.path
  if (source.kind === "upload") return source.fileName
  return source.url
}

function fence(text: string, info: string): string {
  const longest = Math.max(2, ...(text.match(/`{3,}/gu) ?? []).map((run) => run.length))
  const marker = "`".repeat(longest + 1)
  return `${marker}${info}\n${text}\n${marker}`
}

function block(blockValue: PaperBlock, paperId: string): string {
  switch (blockValue.kind) {
    case "sentence":
      return blockValue.ja === null
        ? `${blockValue.en}\n\n<!-- translation pending: ${blockValue.id} -->`
        : `${blockValue.en}\n\n${blockValue.ja}`
    case "equation":
      return fence(blockValue.text, blockValue.format)
    case "code":
      return fence(blockValue.text, blockValue.language ?? "")
    case "figure":
      // Relative to the papers directory, where the Markdown file is written.
      return `![${blockValue.label}](.paper-reader/figures/${paperId}/${blockValue.file})`
  }
}

function referenceLine(reference: PaperReference): string {
  return reference.label === null ? reference.text : `${reference.label} ${reference.text}`
}

function section(
  paperId: string,
  sectionValue: PaperSection,
  references: ReadonlyMap<string, PaperReference>,
): string {
  const parts = [
    `## ${BUCKET_LABELS_JA[sectionValue.bucket]}（原文: ${sectionValue.originalHeading}）`,
    ...sectionValue.blocks.map((value) => block(value, paperId)),
    ...sectionValue.referenceIds.flatMap((id) => {
      const reference = references.get(id)
      return reference === undefined ? [] : [referenceLine(reference)]
    }),
  ]
  return parts.join("\n\n")
}

/**
 * Deterministic UTF-8/LF Markdown export: metadata, the six user-written memo
 * answers verbatim, then the bilingual body in Ochiai order. Nothing generated.
 */
export function renderMarkdown(record: PaperReaderRecord, exportedAt: number): string {
  const summary = record.summary
  const references = new Map(record.references.map((reference) => [reference.id, reference]))
  const frontMatter = [
    "---",
    "paperReaderVersion: 1",
    `paperId: ${JSON.stringify(summary.id)}`,
    `title: ${JSON.stringify(summary.title)}`,
    `authors: ${JSON.stringify(summary.authors)}`,
    `year: ${JSON.stringify(summary.year)}`,
    `doi: ${JSON.stringify(summary.doi)}`,
    `arxivId: ${JSON.stringify(summary.arxivId)}`,
    `source: ${JSON.stringify(sourceText(record))}`,
    `exportedAt: ${JSON.stringify(new Date(exportedAt).toISOString())}`,
    "---",
  ].join("\n")
  const memo: string[] = ["## 読書メモ"]
  for (const [index, id] of MEMO_QUESTION_IDS.entries()) {
    const answer = record.memo[id]
    memo.push(`### ${index + 1}. ${MEMO_QUESTIONS_JA[id]}`)
    memo.push(answer.text.trim() === "" ? UNANSWERED : answer.text)
    if (id === "q6" && answer.referenceIds.length > 0) {
      memo.push("#### 選択した参考文献（原文）")
      memo.push(
        answer.referenceIds
          .flatMap((referenceId) => {
            const reference = references.get(referenceId)
            return reference === undefined ? [] : [`- ${referenceLine(reference)}`]
          })
          .join("\n"),
      )
    }
  }
  const body = stableSectionOrder(record.sections).map((value) =>
    section(record.summary.id, value, references),
  )
  const text = [frontMatter, `# ${summary.title}`, ...memo, ...body].join("\n\n")
  return `${text.replace(/\r\n?/gu, "\n")}\n`
}
